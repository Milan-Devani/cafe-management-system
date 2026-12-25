import { timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { Queue, Worker, type ConnectionOptions } from 'bullmq'
import { db } from './data.js'
import { fail, hash, one, rateLimit } from './http.js'

export const jobs = Router()
const queueName = 'cafe-reactivation'
let queue: Queue | undefined

type Message = { id: string; cafe_id: string; phone: string; template_name: string; template_language: string; baileys_message: string | null }

export async function queueReactivation() {
  return db.query(`insert into campaign_recipients(cafe_id,campaign_id,customer_id,cycle_key)
    select c.cafe_id,c.id,g.id,g.last_visit_at::text
    from campaigns c join customers g on g.cafe_id=c.cafe_id
    left join cafe_settings cfg on cfg.cafe_id=c.cafe_id
    where c.status='active' and g.marketing_consent and g.last_visit_at is not null
      and coalesce(cfg.settings->>'reactivationEnabled','true')='true'
      and g.last_visit_at <= now() - c.inactivity_days * interval '1 day'
      and g.visits >= coalesce((c.settings->>'minVisits')::int,1)
      and not exists (select 1 from campaign_recipients r where r.cafe_id=c.cafe_id
        and r.campaign_id=c.id and r.customer_id=g.id and r.cycle_key=g.last_visit_at::text)
      and not exists (
        select 1 from campaign_recipients r
        where r.cafe_id=c.cafe_id and r.campaign_id=c.id and r.customer_id=g.id
          and r.status not in ('skipped','failed','cancelled')
          and r.created_at > now()-coalesce((c.settings->>'cooldownDays')::int,30)*interval '1 day'
      )
    order by g.last_visit_at limit 250
    on conflict (cafe_id,campaign_id,customer_id,cycle_key) do nothing`)
}

async function claimMessage(linked = false) {
  return db.transaction(async (tx) => {
    const candidate = await one<Message & { eligible: boolean }>(tx, `select
      r.id,r.cafe_id,g.phone,c.template_name,c.template_language,${linked ? 'c.baileys_message' : 'null::text as baileys_message'},
      (c.status='active' and coalesce(cfg.settings->>'reactivationEnabled','true')='true'
       and g.marketing_consent and g.last_visit_at is not null
       and r.cycle_key=g.last_visit_at::text
       and g.last_visit_at <= now()-c.inactivity_days*interval '1 day') eligible
      from campaign_recipients r join campaigns c on (c.cafe_id,c.id)=(r.cafe_id,r.campaign_id)
      join customers g on (g.cafe_id,g.id)=(r.cafe_id,r.customer_id)
      left join cafe_settings cfg on cfg.cafe_id=c.cafe_id
      where r.status in ('pending','retry') and r.next_attempt_at <= now()
      order by r.next_attempt_at,r.id limit 1 for update of r skip locked`)
    if (!candidate) return undefined
    await tx.query("update campaign_recipients set status=$2,attempts=attempts+1,next_attempt_at=now()+interval '15 minutes' where id=$1",
      [candidate.id, candidate.eligible ? 'sending' : 'skipped'])
    return candidate
  })
}

export async function runReactivation(config: { token: string; phoneId: string; version: string }, deliver = fetch) {
  const sweep = await queueReactivation()
  await db.query("update campaign_recipients set status='failed',last_error='Delivery outcome unknown' where status='sending' and next_attempt_at < now()")
  let sent = 0
  let failed = 0
  let skipped = 0
  for (let processed = 0; processed < 10; processed++) {
    const message = await claimMessage()
    if (!message) break
    if (!message.eligible) { skipped++; continue }
    try {
      const response = await deliver(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: message.phone.replace(/^\+/, ''), type: 'template',
          template: { name: message.template_name, language: { code: message.template_language } } }),
        signal: AbortSignal.timeout(4_000),
      })
      if (response.status === 429) {
        await db.query(`update campaign_recipients set status=case when attempts<4 then 'retry' else 'failed' end,
          next_attempt_at=now()+(attempts*interval '1 hour'),last_error='Provider rate limit' where id=$1 and status='sending'`, [message.id])
        failed++
        continue
      }
      const reply = response.ok ? await response.json() as { messages?: { id?: string }[] } : undefined
      const providerRef = reply?.messages?.[0]?.id
      if (!providerRef) {
        await db.query("update campaign_recipients set status='failed',last_error=$2 where id=$1 and status='sending'",
          [message.id, response.ok ? 'Delivery outcome unknown' : `Provider HTTP ${response.status}`])
        failed++
        continue
      }
      await db.query("update campaign_recipients set status='sent',provider_ref=$2,last_error=null where id=$1 and status='sending'", [message.id, providerRef])
      sent++
    } catch {
      await db.query("update campaign_recipients set status='failed',last_error='Delivery outcome unknown' where id=$1 and status='sending'", [message.id])
      failed++
    }
  }
  return { queued: sweep.rowCount, sent, failed, skipped }
}

export async function runLinkedReactivation() {
  const { sendWhatsapp, whatsappConnected } = await import('./whatsapp-link.js')
  const sweep = await queueReactivation()
  await db.query("update campaign_recipients set status='failed',last_error='Delivery outcome unknown' where status='sending' and next_attempt_at < now()")
  let sent = 0, failed = 0, skipped = 0
  for (let processed = 0; processed < 10; processed++) {
    const message = await claimMessage(true)
    if (!message) break
    if (!message.eligible) { skipped++; continue }
    if (!message.baileys_message) {
      await db.query("update campaign_recipients set status='failed',last_error='Linked WhatsApp message is empty' where id=$1 and status='sending'", [message.id])
      failed++
      continue
    }
    if (!whatsappConnected(message.cafe_id)) {
      await db.query("update campaign_recipients set status='retry',next_attempt_at=now()+interval '15 minutes',last_error='WhatsApp disconnected' where id=$1 and status='sending'", [message.id])
      continue
    }
    try {
      const providerRef = await sendWhatsapp(message.cafe_id, message.phone, message.baileys_message)
      await db.query("update campaign_recipients set status='sent',provider_ref=$2,last_error=null where id=$1 and status='sending'", [message.id, providerRef])
      sent++
    } catch {
      await db.query("update campaign_recipients set status='failed',last_error='Delivery outcome unknown' where id=$1 and status='sending'", [message.id])
      failed++
    }
  }
  return { queued: sweep.rowCount, sent, failed, skipped }
}

function runCampaignJob() {
  return process.env.WHATSAPP_CAMPAIGN_PROVIDER === 'baileys' ? runLinkedReactivation() : runReactivation(providerConfig())
}

function providerConfig() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || ''
  const version = process.env.WHATSAPP_GRAPH_VERSION || ''
  if (!token || !/^\d{5,30}$/.test(phoneId) || !/^v\d+\.\d+$/.test(version)) fail(503, 'WHATSAPP_UNAVAILABLE', 'Configure an authorized WhatsApp provider before running campaigns.')
  return { token, phoneId, version }
}

export function startReactivationWorker() {
  if (!process.env.REDIS_URL) return async () => {}
  const url = new URL(process.env.REDIS_URL)
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') throw new Error('REDIS_URL must be a redis or rediss URL.')
  const connection: ConnectionOptions = {
    host: url.hostname, port: Number(url.port || 6379), db: Number(url.pathname.slice(1) || 0),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    ...(url.protocol === 'rediss:' ? { tls: { servername: url.hostname } } : {}),
  }
  const publisher = new Queue(queueName, { connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false } })
  const worker = new Worker(queueName, () => runCampaignJob(), { connection })
  queue = publisher
  const report = (error: Error) => console.error(JSON.stringify({ level: 'error', service: queueName, name: error.name }))
  publisher.on('error', report)
  worker.on('error', report)
  worker.on('failed', (_job, error) => report(error))
  return async () => {
    queue = undefined
    await Promise.all([publisher.close(), worker.close()])
  }
}

jobs.post('/reactivation', rateLimit(12, 60_000), async (req, res) => {
  const secret = process.env.INTERNAL_CRON_SECRET
  if (!secret || secret.length < 32) fail(503, 'JOB_DISABLED', 'The scheduled job is disabled.')
  const authorization = req.get('Authorization') ?? ''
  if (!timingSafeEqual(Buffer.from(hash(authorization)), Buffer.from(hash(`Bearer ${secret}`)))) fail(401, 'SIGN_IN_REQUIRED', 'This job requires authorization.')
  if (process.env.WHATSAPP_CAMPAIGN_PROVIDER !== 'baileys') providerConfig()
  if (queue) {
    const job = await queue.add('reactivation', {}, { jobId: `hour-${Math.floor(Date.now() / 3_600_000)}`, removeOnComplete: 96, removeOnFail: 96 })
    res.status(202).json({ jobId: job.id })
    return
  }
  res.json(await runCampaignJob())
})

import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '../server/data.js'

let db: Database
let run: typeof import('../server/reactivation.js').runReactivation
const cafe = '11111111-1111-4111-8111-111111111111'
const provider = { token: 'test-token', phoneId: '12345', version: 'v25.0' }

beforeAll(async () => {
  vi.stubEnv('DEMO_DATABASE_PATH', ':memory:')
  vi.stubEnv('DATABASE_URL', '')
  const data = await import('../server/data.js')
  db = data.db
  run = (await import('../server/reactivation.js')).runReactivation
  await db.query('update customers set marketing_consent=false')
  await db.query(`update cafe_settings set settings=settings||'{"reactivationEnabled":true}'::jsonb where cafe_id=$1`, [cafe])
  await db.query(`insert into campaigns(cafe_id,name,template_name,status,inactivity_days)
    values($1,'Reactivation test','welcome_back','active',30)`, [cafe])
  const fixtures = [
    { name: 'At threshold', phone: '+919101000001', days: 30, consent: true },
    { name: 'Under threshold', phone: '+919101000002', days: 29, consent: true },
    { name: 'No consent', phone: '+919101000003', days: 60, consent: false },
    { name: 'Rate limited', phone: '+919101000004', days: 45, consent: true },
  ]
  for (const entry of fixtures) await db.query(`insert into customers(cafe_id,name,phone,marketing_consent,visits,last_visit_at)
    values($1,$2,$3,$4,3,now()-$5::int*interval '1 day')`, [cafe, entry.name, entry.phone, entry.consent, entry.days])
}, 30_000)

afterAll(async () => {
  await db?.close()
  vi.unstubAllEnvs()
})

it('checks consent and inactivity, prevents duplicate sends, and skips a guest who returns before a retry', async () => {
  const deliver = vi.fn<typeof fetch>()
  deliver.mockImplementation(async (_url, options) => {
    const payload = JSON.parse(String(options?.body)) as { to: string; template: { name: string } }
    expect(payload.template.name).toBe('welcome_back')
    return payload.to.endsWith('0004')
      ? new Response(null, { status: 429 })
      : Response.json({ messages: [{ id: 'test-provider-reference' }] })
  })
  expect(await run(provider, deliver)).toMatchObject({ sent: 1, failed: 1 })
  expect(await run(provider, deliver)).toMatchObject({ sent: 0, failed: 0 })
  expect(deliver).toHaveBeenCalledTimes(2)

  await db.query("update customers set last_visit_at=now() where phone='+919101000004'")
  await db.query("update campaign_recipients set next_attempt_at=now() where status='retry'")
  expect(await run(provider, deliver)).toMatchObject({ sent: 0, skipped: 1 })
  expect(deliver).toHaveBeenCalledTimes(2)
  const recipients = await db.query<{ status: string }>('select status from campaign_recipients order by status')
  expect(recipients.rows.map((entry) => entry.status)).toEqual(['sent', 'skipped'])
})

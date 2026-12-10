import { Router, raw } from 'express'
import { z } from 'zod'
import { getGuest, getStaff } from './auth.js'
import { frontendUrl, production } from './config.js'
import { db } from './data.js'
import { audit, mutate } from './events.js'
import { HttpError, fail, idempotencyKey, json, money, one, qrText, rateLimit, uuid } from './http.js'
import { activeCheckout, lockSession, recordPayment } from './operations.js'
import { configuredPaymentProvider, providerName, verifiedPaymentSignature, type ProviderName } from './payment-providers.js'
import { getBill, getCafe, getQr } from './queries.js'
import { directChannel, slugInput } from './fulfillment-data.js'

interface Intent {
  id: string; cafe_id: string; table_session_id: string; customer_id: string; provider: ProviderName
  amount: number; currency: string; status: string; provider_id: string | null
  checkout_url: string | null; expires_at: Date; created_at: Date
}

type Refund = { id: string; payment_id: string; amount: number; reason: string; status: string; provider_reference: string | null }
type StoredPayment = { id: string; amount: number; method: string; reference: string | null; table_session_id: string | null }
export const checkout = Router()
export const paymentWebhooks = Router()

const enabled = (name: ProviderName, cafe: { slug:string; settings:Record<string,unknown> }) => {
  return (!production || process.env.PAYMENT_CAFE_SLUG === cafe.slug) && cafe.settings.onlinePaymentProvider === name && configuredPaymentProvider(name)
}
function requireProvider(name: ProviderName) {
  const gateway = configuredPaymentProvider(name)
  if (!gateway) fail(503, 'GATEWAY_UNAVAILABLE', 'The payment provider is unavailable.')
  return gateway
}
const view = (intent: Intent) => ({
  id: intent.id, status: intent.status, provider: intent.provider, amount: intent.amount,
  currency: intent.currency, checkoutUrl: intent.status === 'open' ? intent.checkout_url : null, expiresAt: intent.expires_at,
})
async function gatewayCall<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) {
    if (error instanceof HttpError) throw error
    fail(502, 'GATEWAY_UNAVAILABLE', 'The provider did not confirm the result. Check payment status before trying another method.')
  }
}

async function saveLink(intent: Intent, link: { id: string; url: string }) {
  return await one<Intent>(db, `update payment_intents set provider_id=$3,checkout_url=$4,status='open'
    where cafe_id=$1 and id=$2 and status='creating' returning *`, [intent.cafe_id, intent.id, link.id, link.url])
    ?? await one<Intent>(db, 'select * from payment_intents where cafe_id=$1 and id=$2', [intent.cafe_id,intent.id])
    ?? intent
}

async function settle(intent: Intent, cancel = false) {
  if (!['creating','open'].includes(intent.status)) return intent
  const gateway = requireProvider(intent.provider)
  if (intent.status === 'creating' && !intent.provider_id) {
    // A process may have lost the create response. Look up the original merchant reference.
    if (Date.now() - new Date(intent.created_at).getTime() < 12_000) return intent
    const recovered = await gatewayCall(() => gateway.lookup(intent.id))
    if (!recovered) {
      if (Date.now() < new Date(intent.expires_at).getTime() + 120_000) return intent
      return await one<Intent>(db, "update payment_intents set status='expired' where id=$1 and status='creating' returning *", [intent.id]) ?? intent
    }
    intent = await saveLink(intent, recovered)
  }
  if (!intent.provider_id || intent.status !== 'open') return intent
  const source = { id: intent.id, providerId: intent.provider_id, amount: intent.amount, currency: intent.currency }
  let status = await gatewayCall(() => gateway.status(source))
  if (cancel && status.status === 'open') {
    try { await gateway.cancel(source.providerId) } catch { /* The provider may have captured the payment while cancelling. */ }
    status = await gatewayCall(() => gateway.status(source))
  }
  if (status.status === 'paid') {
    await recordPayment({ cafeId: intent.cafe_id }, intent.table_session_id, { idempotencyKey: `online-${intent.id}`, method: 'upi' },
      { id: intent.id, provider: intent.provider, amount: status.amount, paymentId: status.paymentId, orderId: status.orderId })
    return { ...intent, status: 'paid' }
  }
  if (status.status === 'expired' || status.status === 'cancelled') {
    return await one<Intent>(db, "update payment_intents set status=$2 where id=$1 and status='open' returning *", [intent.id, status.status])
      ?? await one<Intent>(db, 'select * from payment_intents where id=$1', [intent.id]) ?? intent
  }
  return intent
}

checkout.get('/customer/checkout', async (req, res) => {
  const guest = await getGuest(req)
  const cafe = await getCafe(db, guest.cafeId)
  const provider = providerName.safeParse(cafe.settings.onlinePaymentProvider)
  const existing = await one<Intent>(db, `select * from payment_intents where cafe_id=$1 and table_session_id=$2
    and customer_id=$3 order by created_at desc limit 1`, [guest.cafeId, guest.sessionId, guest.id])
  res.json({ provider: provider.success && enabled(provider.data,cafe) ? provider.data : null, intent: existing ? view(existing) : null })
})

checkout.post('/customer/checkout', rateLimit(15, 60_000), async (req, res) => {
  const guest = await getGuest(req)
  const { qr, channel, cafe: slug } = z.object({ qr: qrText.optional(), channel: directChannel.optional(), cafe: slugInput.optional() })
    .refine((input) => Boolean(input.qr) !== Boolean(input.channel && input.cafe),'Select a table, pickup or delivery.').parse(req.body)
  const table = qr ? await getQr(db, qr) : undefined
  const cafe = await getCafe(db, guest.cafeId)
  const name = providerName.safeParse(cafe.settings.onlinePaymentProvider)
  const gateway = name.success ? enabled(name.data, cafe) : undefined
  if (!name.success || !gateway) fail(503, 'GATEWAY_UNAVAILABLE', 'Online checkout is unavailable for this café.')
  const selected = name.data
  const prepared = await mutate(guest.cafeId,async (tx,emit) => {
    const session = await lockSession(tx, guest.cafeId, guest.sessionId)
    const correctContext = table ? table.cafe_id === guest.cafeId && table.id === session.table_id
      : session.channel === channel && cafe.slug === slug
    if (!correctContext || session.status !== 'active') fail(409, 'SESSION_CLOSED', 'This dining session is unavailable.')
    const buyer = await one<{ phone: string }>(tx, `select c.phone from customers c join orders o
      on (o.cafe_id,o.customer_id)=(c.cafe_id,c.id)
      where c.cafe_id=$1 and c.id=$2 and o.table_session_id=$3 and o.status not in ('rejected','cancelled') limit 1`, [guest.cafeId, guest.id, guest.sessionId])
    if (!buyer) fail(403, 'ORDER_REQUIRED', 'Place an order before paying at this table.')
    if (selected === 'cashfree' && (cafe.currency !== 'INR' || !/^\+91\d{10}$/.test(buyer.phone))) {
      fail(400, 'PAYMENT_DETAILS_UNSUPPORTED', 'Cashfree requires an INR bill and an Indian phone number.')
    }
    const checkout = await activeCheckout(tx, guest.cafeId, guest.sessionId)
    if (checkout) {
      const existing = (await one<Intent>(tx, 'select * from payment_intents where cafe_id=$1 and id=$2', [guest.cafeId, checkout.id]))!
      if (existing.customer_id !== guest.id) fail(409, 'CHECKOUT_ACTIVE', 'Another guest has opened checkout for this bill.')
      return { intent: existing, created: false, buyer }
    }
    const bill = await getBill(tx, guest.cafeId, guest.sessionId)
    if (bill.due <= 0) fail(409, 'NOTHING_TO_PAY', 'There is no outstanding amount to pay online.')
    const unserved = await one(tx, `select id from orders where cafe_id=$1 and table_session_id=$2
      and status in ('new','accepted','preparing','ready') limit 1`, [guest.cafeId, guest.sessionId])
    if (unserved) fail(409, 'ORDERS_IN_PROGRESS', 'Online checkout opens once all orders are marked as served.')
    const intent = await one<Intent>(tx, `insert into payment_intents
      (cafe_id,table_session_id,customer_id,provider,amount,currency,expires_at) values ($1,$2,$3,$4,$5,$6,now()+interval '30 minutes') returning *`,
    [guest.cafeId, guest.sessionId, guest.id, selected, bill.due, cafe.currency])
    await emit('payment.checkout.started',intent!.id,session.id)
    return { intent: intent!, created: true, buyer }
  })
  const { intent } = prepared
  if (!prepared.created) {
    res.json(view(await settle(intent)))
    return
  }
  const returnUrl = new URL(qr ? `/menu/${encodeURIComponent(qr)}` : '/menu', frontendUrl)
  if (channel && slug) {
    returnUrl.searchParams.set('cafe', slug)
    returnUrl.searchParams.set('channel',channel)
  }
  returnUrl.searchParams.set('checkout', intent.id)
  const link = await gatewayCall(() => gateway.create({ id: intent.id, amount: intent.amount,
    currency: intent.currency, expiresAt: new Date(intent.expires_at), returnUrl: returnUrl.href }, prepared.buyer))
  res.status(201).json(view(await saveLink(intent, link)))
})

checkout.post('/customer/checkout/:id/reconcile', rateLimit(40, 60_000), async (req,res) => {
  const guest = await getGuest(req)
  const intent = await one<Intent>(db, 'select * from payment_intents where cafe_id=$1 and table_session_id=$2 and customer_id=$3 and id=$4',
    [guest.cafeId, guest.sessionId, guest.id, uuid.parse(req.params.id)])
  if (!intent) fail(404, 'PAYMENT_NOT_FOUND', 'This checkout could not be found.')
  res.json(view(await settle(intent)))
})

checkout.get('/owner/sessions/:id/checkout', async (req,res) => {
  const staff = await getStaff(req,'payment')
  const intent = await one<Intent>(db, `select * from payment_intents where cafe_id=$1 and table_session_id=$2
    and status in ('creating','open') limit 1`, [staff.cafeId,uuid.parse(req.params.id)])
  res.json(intent ? { ...view(intent), checkoutUrl: null } : null)
})

checkout.post('/owner/sessions/:id/checkout/reconcile', rateLimit(25,60_000), async (req,res) => {
  const staff = await getStaff(req,'payment')
  const { cancel } = z.object({ cancel: z.boolean().default(false) }).parse(req.body)
  const intent = await one<Intent>(db, `select * from payment_intents where cafe_id=$1 and table_session_id=$2
    and status in ('creating','open') limit 1`, [staff.cafeId,uuid.parse(req.params.id)])
  if (!intent) { res.json(null); return }
  res.json({ ...view(await settle(intent,cancel)), checkoutUrl: null })
})

const webhookPayload = z.object({
  event: z.string().optional(),
  payload: z.object({ payment_link: z.object({ entity: z.object({ id: z.string(), reference_id: z.string().optional() }) }).optional() }).optional(),
  data: z.object({ link_id: z.string().optional(), link: z.object({ link_id: z.string().optional() }).optional() }).optional(),
})

paymentWebhooks.post('/:provider', raw({ type: 'application/json', limit: '64kb' }), async (req,res) => {
  const name = providerName.parse(req.params.provider)
  const signature = req.get(name === 'razorpay' ? 'x-razorpay-signature' : 'x-webhook-signature') ?? ''
  if (!Buffer.isBuffer(req.body) || !verifiedPaymentSignature(name, req.body, signature, req.get('x-webhook-timestamp'))) {
    fail(401, 'INVALID_SIGNATURE', 'The provider signature could not be verified.')
  }
  let source: unknown
  try { source = JSON.parse(req.body.toString('utf8')) } catch { fail(400,'INVALID_JSON','The request data could not be read.') }
  const event = webhookPayload.parse(source)
  const id = name === 'razorpay' ? event.payload?.payment_link?.entity.id : event.data?.link_id ?? event.data?.link?.link_id
  const merchantReference = uuid.safeParse(name === 'razorpay' ? event.payload?.payment_link?.entity.reference_id : id)
  if (id && /^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
    let intent = await one<Intent>(db,'select * from payment_intents where provider=$1 and provider_id=$2',[name,id])
    if (!intent && merchantReference.success) {
      intent = await one<Intent>(db,"select * from payment_intents where provider=$1 and id=$2 and status='creating'",[name,merchantReference.data])
      if (intent) {
        const link = await gatewayCall(() => requireProvider(name).lookup(intent!.id,id))
        if (link) intent = await saveLink(intent,link)
      }
    }
    if (intent) await settle(intent)
  }
  res.status(204).end()
})

const refundInput = z.object({ amount: money.positive(), reason: z.string().trim().min(3).max(120), idempotencyKey })
async function completedRefund(cafeId: string, refund: Refund, status: 'pending' | 'failed' | 'completed', reference: string) {
  return mutate(cafeId, async (tx, emit) => {
    const row = await one<Refund>(tx, `update payment_refunds set status=$3,provider_reference=coalesce($4,provider_reference),
      completed_at=case when $3='completed' then now() else null end where cafe_id=$1 and id=$2 and status='pending' returning *`,
    [cafeId,refund.id,status,reference || null])
    if (row && status !== 'pending') await emit(`payment.refund.${status}`, row.payment_id)
    return row ?? await one<Refund>(tx,'select * from payment_refunds where cafe_id=$1 and id=$2',[cafeId,refund.id]) ?? refund
  })
}
async function cashfreeOrder(cafeId: string,payment: StoredPayment) {
  return (await one<{ provider_order_id: string }>(db, `select provider_order_id from payment_intents where cafe_id=$1 and table_session_id=$2
    and provider='cashfree' and status='paid' order by created_at desc limit 1`,[cafeId,payment.table_session_id]))?.provider_order_id ?? null
}

checkout.get('/owner/payments/:id/refunds', async (req,res) => {
  const staff = await getStaff(req,'finance')
  const rows = await db.query('select * from payment_refunds where cafe_id=$1 and payment_id=$2 order by created_at desc',[staff.cafeId,uuid.parse(req.params.id)])
  res.json(json(rows.rows))
})

checkout.post('/owner/payments/:id/refunds', rateLimit(20,60_000), async (req,res) => {
  const staff = await getStaff(req,'dashboard')
  const id = uuid.parse(req.params.id)
  const input = refundInput.parse(req.body)
  const operation = await mutate(staff.cafeId, async (tx,emit) => {
    const payment = await one<StoredPayment>(tx,"select * from payments where cafe_id=$1 and id=$2 and status='completed' for update",[staff.cafeId,id])
    if (!payment) fail(404,'PAYMENT_NOT_FOUND','This completed payment could not be found.')
    const prior = await one<Refund>(tx,'select * from payment_refunds where cafe_id=$1 and idempotency_key=$2',[staff.cafeId,input.idempotencyKey])
    if (prior) {
      if (prior.payment_id !== id || prior.amount !== input.amount) fail(409,'REFUND_KEY_IN_USE','This refund reference already belongs to another refund.')
      return { payment, refund: prior, first: false }
    }
    const allocated = await one<{ total: number }>(tx,`select coalesce(sum(amount),0)::int total from payment_refunds
      where cafe_id=$1 and payment_id=$2 and status<>'failed'`,[staff.cafeId,id])
    if (input.amount > payment.amount-(allocated?.total ?? 0)) fail(409,'REFUND_TOO_LARGE','The refund exceeds the available payment balance.')
    const parsed = providerName.safeParse(payment.method)
    if (parsed.success) requireProvider(parsed.data)
    const refund = await one<Refund>(tx,`insert into payment_refunds(cafe_id,payment_id,amount,reason,idempotency_key,status,completed_at)
      values($1,$2,$3,$4,$5,$6,case when $6='completed' then now() else null end) returning *`,
    [staff.cafeId,id,input.amount,input.reason,input.idempotencyKey,parsed.success ? 'pending' : 'completed'])
    await audit(tx,staff,'payment.refund.requested',refund!.id,{ amount: input.amount })
    await emit(parsed.success ? 'payment.refund.pending' : 'payment.refund.completed',id)
    return { payment,refund:refund!,first:true }
  })
  const { payment,refund,first } = operation
  const name = providerName.safeParse(payment.method)
  if (first && name.success && payment.reference) {
    const provider = requireProvider(name.data)
    const orderId = name.data === 'cashfree' ? await cashfreeOrder(staff.cafeId,payment) : null
    const outcome = await gatewayCall(() => provider.refund(payment.reference!,orderId,refund.id,refund.amount,refund.reason))
    res.status(201).json(json(await completedRefund(staff.cafeId,refund,outcome.status,outcome.reference)))
    return
  }
  res.status(first ? 201 : 200).json(json(refund))
})

checkout.post('/owner/payments/:id/refunds/:refundId/reconcile', async (req,res) => {
  const staff = await getStaff(req,'dashboard')
  const paymentId = uuid.parse(req.params.id)
  const id = uuid.parse(req.params.refundId)
  const result = await one<Refund & { method: string; reference: string | null; table_session_id: string | null }>(db, `select r.*,p.method,p.reference,p.table_session_id
    from payment_refunds r join payments p on (p.cafe_id,p.id)=(r.cafe_id,r.payment_id)
    where r.cafe_id=$1 and r.payment_id=$2 and r.id=$3`,[staff.cafeId,paymentId,id])
  if (!result) fail(404,'REFUND_NOT_FOUND','This refund could not be found.')
  const name = providerName.safeParse(result.method)
  if (result.status !== 'pending' || !name.success || !result.reference) { res.json(json(result)); return }
  const provider = requireProvider(name.data)
  const orderId = name.data === 'cashfree' ? await cashfreeOrder(staff.cafeId,{ ...result,id:paymentId }) : null
  const outcome = await gatewayCall(() => provider.refundStatus(result.reference!,orderId,id,result.provider_reference))
  res.json(json(await completedRefund(staff.cafeId,result,outcome.status,outcome.reference)))
})

import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { fail } from './http.js'

export const providerName = z.enum(['razorpay', 'cashfree'])
export type ProviderName = z.infer<typeof providerName>
type Link = { id: string; url: string }
type Buyer = { phone: string }
type Capture = { status: 'paid'; amount: number; currency: string; paymentId: string; orderId?: string }
type LinkStatus = Capture | { status: 'open' | 'expired' | 'cancelled' }
type Refund = { status: 'completed' | 'failed' | 'pending'; reference: string }
type Charge = { id: string; amount: number; currency: string; expiresAt: Date; returnUrl: string }
export type IntentLink = { providerId: string; amount: number; currency: string; id: string }
export interface PaymentProvider {
  create(input: Charge, buyer: Buyer): Promise<Link>
  lookup(reference: string, providerId?: string): Promise<Link | undefined>
  status(link: IntentLink): Promise<LinkStatus>
  cancel(providerId: string): Promise<void>
  refund(paymentId: string, orderId: string | null, id: string, amount: number, reason: string): Promise<Refund>
  refundStatus(paymentId: string, orderId: string | null, id: string, reference: string | null): Promise<Refund>
}

const gatewayId = z.string().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/)
const identifier = z.union([gatewayId, z.number().int().nonnegative().safe()]).transform(String)
const razorLink = z.object({ id: gatewayId, short_url: z.url(), reference_id: z.string(), amount: z.number().int(),
  amount_paid: z.number().int(), currency: z.string(), status: z.string(),
  payments: z.array(z.object({ payment_id: gatewayId })).nullish(),
})
const cashLink = z.object({ link_id: gatewayId, link_url: z.url(), link_amount: z.number(),
  link_amount_paid: z.number(), link_currency: z.string(), link_status: z.string() })
const cashRefund = z.object({ refund_status: z.string(), cf_refund_id: identifier })
const razorRefund = z.object({ status: z.string(), id: gatewayId, receipt: z.string().nullish() })
const minor = (value: number) => Math.round(value * 100)
const segment = encodeURIComponent

class GatewayError extends Error {
  constructor(readonly status: number) { super('Gateway request failed') }
}

function transport(origin: string, headers: Record<string, string>, send: typeof fetch) {
  return async (path: string, body?: object, extraHeaders?: Record<string, string>) => {
    let response: Response
    try {
      response = await send(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: { ...headers, ...extraHeaders, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
    } catch { throw new GatewayError(0) }
    if (!response.ok) throw new GatewayError(response.status)
    return await response.json() as unknown
  }
}

function webLink(id: string, value: string, domains: string[]): Link {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || !domains.some((host) => url.hostname === host || url.hostname.endsWith('.' + host))) {
    fail(502, 'INVALID_CHECKOUT_URL', 'The payment provider returned an invalid checkout address.')
  }
  return { id, url: url.href }
}

export function configuredPaymentProvider(name: ProviderName, send: typeof fetch = fetch): PaymentProvider | undefined {
  if (name === 'razorpay') {
    const key = process.env.RAZORPAY_KEY_ID
    const secret = process.env.RAZORPAY_KEY_SECRET
    if (!key || !secret) return undefined
    return razorpay(transport('https://api.razorpay.com/v1', { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}` }, send))
  }
  const key = process.env.CASHFREE_APP_ID
  const secret = process.env.CASHFREE_SECRET_KEY
  if (!key || !secret) return undefined
  const origin = process.env.CASHFREE_MODE === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg'
  return cashfree(transport(origin, { 'x-client-id': key, 'x-client-secret': secret, 'x-api-version': '2025-01-01' }, send))
}

function razorpay(call: ReturnType<typeof transport>): PaymentProvider {
  const link = (data: z.infer<typeof razorLink>) => webLink(data.id, data.short_url, ['rzp.io', 'razorpay.com'])
  async function read(id: string) { return razorLink.parse(await call(`/payment_links/${segment(id)}`)) }
  function refundState(data: z.infer<typeof razorRefund>): Refund {
    return { status: data.status === 'processed' ? 'completed' : data.status === 'failed' ? 'failed' : 'pending', reference: data.id }
  }
  return {
    async create(args) {
      const data = razorLink.parse(await call('/payment_links', { amount: args.amount, currency: args.currency, reference_id: args.id,
        expire_by: Math.floor(args.expiresAt.getTime() / 1000), description: 'Café order',
        accept_partial: false, notify: { sms: false, email: false }, reminder_enable: false,
        callback_url: args.returnUrl, callback_method: 'get',
      }))
      if (data.reference_id !== args.id || data.amount !== args.amount || data.currency !== args.currency) {
        fail(502, 'PAYMENT_MISMATCH', 'The payment provider returned a different charge.')
      }
      return link(data)
    },
    async lookup(reference, providerId) {
      const data = providerId ? await read(providerId) : z.object({ payment_links: z.array(razorLink) })
        .parse(await call(`/payment_links?reference_id=${segment(reference)}`)).payment_links.find((entry) => entry.reference_id === reference)
      return data?.reference_id === reference ? link(data) : undefined
    },
    async status(input) {
      const data = await read(input.providerId)
      if (data.reference_id !== input.id || data.amount !== input.amount || data.currency !== input.currency) {
        fail(409, 'PAYMENT_MISMATCH', 'The provider charge does not match the café bill.')
      }
      if (data.status === 'expired' || data.status === 'cancelled') {
        if (data.amount_paid) fail(409, 'PAYMENT_MISMATCH', 'The provider reports a partial payment. Review this link before collecting again.')
        return { status: data.status }
      }
      if (data.status !== 'paid') return { status: 'open' }
      const paymentId = data.payments?.[0]?.payment_id
      if (!paymentId || data.payments?.length !== 1 || data.amount_paid !== input.amount) {
        fail(409, 'PAYMENT_MISMATCH', 'The provider payment does not match the café bill.')
      }
      return { status: 'paid', amount: data.amount_paid, currency: data.currency, paymentId }
    },
    async cancel(id) { await call(`/payment_links/${segment(id)}/cancel`, {}) },
    async refund(paymentId, _orderId, id, amount, reason) {
      return refundState(razorRefund.parse(await call(`/payments/${segment(paymentId)}/refund`, {
        amount, receipt: id, notes: { reason },
      }, { 'X-Refund-Idempotency': id })))
    },
    async refundStatus(paymentId, _orderId, id, reference) {
      const path = `/payments/${segment(paymentId)}/refunds`
      if (reference) return refundState(razorRefund.parse(await call(`${path}/${segment(reference)}`)))
      const list = z.object({ items: z.array(razorRefund) }).parse(await call(`${path}?count=100`))
      const matched = list.items.find((entry) => entry.receipt === id)
      return matched ? refundState(matched) : { status: 'pending', reference: '' }
    },
  }
}

function cashfree(call: ReturnType<typeof transport>): PaymentProvider {
  const link = (data: z.infer<typeof cashLink>) => webLink(data.link_id, data.link_url, ['cashfree.com', 'cashfreepg.com', 'cfre.in'])
  const read = async (id: string) => cashLink.parse(await call(`/links/${segment(id)}`))
  const refundState = (data: z.infer<typeof cashRefund>): Refund => ({
    status: data.refund_status === 'SUCCESS' ? 'completed' : ['CANCELLED', 'FAILED'].includes(data.refund_status) ? 'failed' : 'pending',
    reference: data.cf_refund_id,
  })
  return {
    async create(args, buyer) {
      if (args.currency !== 'INR' || !/^\+91\d{10}$/.test(buyer.phone)) fail(400, 'PAYMENT_DETAILS_UNSUPPORTED', 'Cashfree requires an INR bill and an Indian phone number.')
      const data = cashLink.parse(await call('/links', { link_id: args.id, link_amount: args.amount / 100,
        link_currency: args.currency, link_purpose: 'Café order', link_expiry_time: args.expiresAt.toISOString(),
        customer_details: { customer_phone: buyer.phone.slice(3) }, link_partial_payments: false,
        link_notify: { send_sms: false, send_email: false, send_whatsapp: false }, link_auto_reminders: false,
        link_meta: { return_url: args.returnUrl },
      }, { 'x-idempotency-key': args.id }))
      if (data.link_id !== args.id || minor(data.link_amount) !== args.amount || data.link_currency !== args.currency) {
        fail(502, 'PAYMENT_MISMATCH', 'The payment provider returned a different charge.')
      }
      return link(data)
    },
    async lookup(reference) {
      try { return link(await read(reference)) }
      catch (error) { if (error instanceof GatewayError && error.status === 404) return undefined; throw error }
    },
    async status(input) {
      const data = await read(input.providerId)
      if (data.link_id !== input.id || minor(data.link_amount) !== input.amount || data.link_currency !== input.currency) {
        fail(409, 'PAYMENT_MISMATCH', 'The provider charge does not match the café bill.')
      }
      if (data.link_status === 'EXPIRED' || data.link_status === 'CANCELLED') {
        if (data.link_amount_paid) fail(409, 'PAYMENT_MISMATCH', 'The provider reports a partial payment. Review this link before collecting again.')
        return { status: data.link_status === 'EXPIRED' ? 'expired' : 'cancelled' }
      }
      if (data.link_status !== 'PAID') return { status: 'open' }
      const orders = z.array(z.object({ order_id: gatewayId, order_status: z.string() })).parse(await call(`/links/${segment(input.providerId)}/orders`))
      const paidOrders = orders.filter((order) => order.order_status === 'PAID')
      if (paidOrders.length !== 1 || minor(data.link_amount_paid) !== input.amount) fail(409, 'PAYMENT_MISMATCH', 'The provider payments do not match the café bill.')
      const orderId = paidOrders[0].order_id
      const payments = z.array(z.object({ payment_status: z.string(), cf_payment_id: identifier, payment_amount: z.number(), payment_currency: z.string() }))
        .parse(await call(`/orders/${segment(orderId)}/payments`))
      const successes = payments.filter((payment) => payment.payment_status === 'SUCCESS')
      if (successes.length !== 1 || minor(successes[0].payment_amount) !== input.amount || successes[0].payment_currency !== input.currency) {
        fail(409, 'PAYMENT_MISMATCH', 'The provider payment does not match the café bill.')
      }
      return { status: 'paid', amount: input.amount, currency: input.currency, paymentId: successes[0].cf_payment_id, orderId }
    },
    async cancel(id) { await call(`/links/${segment(id)}/cancel`, {}) },
    async refund(_paymentId, orderId, id, amount, reason) {
      if (!orderId) fail(409, 'PAYMENT_NOT_RECONCILED', 'Reconcile the Cashfree payment before refunding it.')
      return refundState(cashRefund.parse(await call(`/orders/${segment(orderId)}/refunds`, { refund_id: id, refund_amount: amount / 100, refund_note: reason }, { 'x-idempotency-key': id })))
    },
    async refundStatus(_paymentId, orderId, id) {
      if (!orderId) fail(409, 'PAYMENT_NOT_RECONCILED', 'Reconcile the Cashfree payment before checking its refund.')
      try { return refundState(cashRefund.parse(await call(`/orders/${segment(orderId)}/refunds/${segment(id)}`))) }
      catch (error) { if (error instanceof GatewayError && error.status === 404) return { status: 'pending', reference: '' }; throw error }
    },
  }
}

export function verifiedPaymentSignature(name: ProviderName, raw: Buffer, signature: string, timestamp?: string) {
  const secret = process.env[name === 'razorpay' ? 'RAZORPAY_WEBHOOK_SECRET' : 'CASHFREE_SECRET_KEY']
  if (!secret || !signature || (name === 'cashfree' && !/^\d{10,15}$/.test(timestamp ?? ''))) return false
  const hmac = createHmac('sha256', secret)
  if (name === 'cashfree') hmac.update(timestamp!)
  const digest = Buffer.from(hmac.update(raw).digest(name === 'cashfree' ? 'base64' : 'hex'))
  const provided = Buffer.from(signature)
  return digest.length === provided.length && timingSafeEqual(digest, provided)
}

import { createHash } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { getStaff } from './auth.js'
import { demo } from './config.js'
import { db } from './data.js'
import { fail, json, one, rateLimit, uuid } from './http.js'
import { orderInput, placeOrder } from './operations.js'

const partners = z.enum(['zomato','swiggy'])
type Partner = z.infer<typeof partners>
export const partnerSandbox = Router()

export interface IncomingPartnerOrder {
  merchantOrderId: string
  notes?: string
  items: { itemId: string; quantity: number }[]
}

const sandboxReference = z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9_-]+$/)
const sandboxLine = z.object({ itemId: uuid, quantity:z.number().int().min(1).max(30) })
const zomatoSandbox = z.object({ restaurantOrder: sandboxReference, remarks: z.string().max(300).optional(),
  products: z.array(sandboxLine).min(1).max(30) })
const swiggySandbox = z.object({ ticket: sandboxReference, note: z.string().max(300).optional(),
  entries: z.array(sandboxLine).min(1).max(30) })

const adapters: Record<Partner,{ normalize(input:unknown):IncomingPartnerOrder }> = {
  zomato: { normalize(input) { const order=zomatoSandbox.parse(input);return { merchantOrderId:order.restaurantOrder,notes:order.remarks,items:order.products } } },
  swiggy: { normalize(input) { const order=swiggySandbox.parse(input);return { merchantOrderId:order.ticket,notes:order.note,items:order.entries } } },
}

partnerSandbox.get('/integrations',async (req,res) => {
  const staff=await getStaff(req,'dashboard')
  const rows=await db.query<{source:string;orders:number}>(`select source,count(*)::int orders from orders
    where cafe_id=$1 and source in ('zomato','swiggy') group by source`,[staff.cafeId])
  res.json(partners.options.map((provider) => ({ provider,mode:demo ? 'local_sandbox' : 'partner_access_required',
    orders:demo ? rows.rows.find((entry) => entry.source===provider)?.orders ?? 0 : 0 })))
})

partnerSandbox.post('/integrations/:provider/sandbox-orders',rateLimit(25,60_000),async (req,res) => {
  const staff=await getStaff(req,'admin')
  if (!demo) fail(404,'SANDBOX_UNAVAILABLE','Partner sandbox orders are available in local demo mode.')
  const provider=partners.parse(req.params.provider)
  const normalized=adapters[provider].normalize(req.body)
  const hash=createHash('sha256').update(`sandbox:${provider}:${normalized.merchantOrderId}`).digest('hex')
  const idempotencyKey=`sandbox-${hash}`
  const session=await one<{ id:string }>(db,`insert into table_sessions(cafe_id,channel,external_key) values($1,$2,$3)
    on conflict (cafe_id,external_key) where external_key is not null do update set external_key=excluded.external_key returning id`,
    [staff.cafeId,provider,idempotencyKey])
  const input=orderInput.parse({ idempotencyKey,items:normalized.items,notes:`Sandbox · ${normalized.merchantOrderId}${normalized.notes ? ` · ${normalized.notes}` : ''}` })
  const order=await placeOrder(staff.cafeId,null,session!.id,null,input,staff)
  res.status(201).json(json(order))
})

import { Router } from 'express'
import { z } from 'zod'
import { getStaff, type Staff } from './auth.js'
import { db } from './data.js'
import { audit, mutate } from './events.js'
import { canUseChannel, directChannel, fulfillmentInput } from './fulfillment-data.js'
import { fail, json, limit, money, one, rateLimit, uuid } from './http.js'
import { lockSession, orderInput, paymentInput, placeOrder, recordPayment } from './operations.js'
import { getBill, getCafe } from './queries.js'

export const fulfillmentRouter = Router()
const zoneInput = z.object({
  name: z.string().trim().min(1).max(80),
  postalPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,10}$/),
  fee: money,
  minimumOrder: money,
  active: z.boolean().default(true),
})

fulfillmentRouter.get('/delivery-zones', async (req,res) => {
  const staff = await getStaff(req,'menuWrite')
  res.json(json((await db.query('select * from delivery_zones where cafe_id=$1 order by postal_prefix',[staff.cafeId])).rows))
})

for (const method of ['post','patch'] as const) fulfillmentRouter[method](method === 'post' ? '/delivery-zones' : '/delivery-zones/:id',async (req,res) => {
  const staff = await getStaff(req,'menuWrite')
  const input = zoneInput.parse(req.body)
  const values = [staff.cafeId,input.name,input.postalPrefix,input.fee,input.minimumOrder,input.active]
  const zone = await mutate(staff.cafeId,async (tx,emit) => {
    const row: { id:string } | undefined = method === 'post'
      ? await one<{ id: string }>(tx,`insert into delivery_zones(cafe_id,name,postal_prefix,fee,minimum_order,active)
        values($1,$2,$3,$4,$5,$6) returning *`,values)
      : await one<{ id: string }>(tx,`update delivery_zones set name=$2,postal_prefix=$3,fee=$4,minimum_order=$5,active=$6
        where cafe_id=$1 and id=$7 returning *`,[...values,z.object({id:uuid}).parse(req.params).id])
    if (!row) fail(404,'ZONE_NOT_FOUND','This delivery zone was not found.')
    await audit(tx,staff,'delivery.zone.saved',row.id)
    await emit('delivery.zone.updated',row.id)
    return row
  })
  res.status(method === 'post' ? 201 : 200).json(json(zone))
})

const allowedRoles = new Set(['owner','manager','cashier','waiter','delivery'])
function remoteStaff(staff: Staff) {
  if (!allowedRoles.has(staff.role)) fail(403,'FORBIDDEN','You do not have permission to manage fulfillment.')
  return staff
}
const driverScoped = (staff: Staff) => staff.role === 'delivery'
type Fulfillment = { id: string; driver_id: string | null; channel: string; table_session_id: string; status: string }

async function authorizedFulfillment(staff: Staff,id: string) {
  const record = await one<Fulfillment>(db,'select * from fulfillments where cafe_id=$1 and id=$2',[staff.cafeId,id])
  if (!record || (driverScoped(staff) && record.driver_id !== staff.id)) fail(404,'FULFILLMENT_NOT_FOUND','This fulfillment was not found.')
  return record
}

fulfillmentRouter.get('/fulfillment',async (req,res) => {
  const staff = remoteStaff(await getStaff(req))
  const count = limit.parse(req.query.limit ?? 100)
  const rows = await db.query(`select f.*,o.id order_id,o.number,o.status order_status,o.total,o.created_at,o.fulfillment_fee,
    c.name customer_name,case when f.channel='delivery' then c.phone end customer_phone,
    s.status session_status,coalesce((select sum(amount) from payments p where p.cafe_id=f.cafe_id
      and p.table_session_id=f.table_session_id and p.status='completed'),0)::int paid,
    exists (select 1 from invoices i where i.cafe_id=f.cafe_id and i.table_session_id=f.table_session_id and i.status='paid') settled,
    m.name driver_name
    from fulfillments f join orders o on (o.cafe_id,o.table_session_id)=(f.cafe_id,f.table_session_id)
    join table_sessions s on (s.cafe_id,s.id)=(f.cafe_id,f.table_session_id)
    left join customers c on (c.cafe_id,c.id)=(o.cafe_id,o.customer_id)
    left join cafe_memberships m on (m.cafe_id,m.id)=(f.cafe_id,f.driver_id)
    where f.cafe_id=$1 and ($2::uuid is null or f.driver_id=$2)
    order by case when f.status in ('queued','out_for_delivery','failed') then 0 else 1 end, o.created_at desc limit $3`,
  [staff.cafeId,driverScoped(staff) ? staff.id : null,count])
  res.json(json(rows.rows))
})

fulfillmentRouter.get('/fulfillment/drivers',async (req,res) => {
  const staff = await getStaff(req,'floor')
  res.json((await db.query("select id,name from cafe_memberships where cafe_id=$1 and active and role='delivery' order by name",[staff.cafeId])).rows)
})

const moveInput = z.object({
  status: z.enum(['queued','out_for_delivery','delivered','collected','failed','cancelled']).optional(),
  driverId: uuid.optional(),
  reason: z.string().trim().min(2).max(160).optional(),
}).refine((input) => input.status !== undefined || input.driverId !== undefined,'Choose an action.')

fulfillmentRouter.patch('/fulfillment/:id',async (req,res) => {
  const staff = remoteStaff(await getStaff(req))
  const id = uuid.parse(req.params.id)
  const input = moveInput.parse(req.body)
  if (driverScoped(staff) && (input.driverId || !['out_for_delivery','delivered','failed'].includes(input.status ?? ''))) fail(403,'FORBIDDEN','Only the café can assign or cancel deliveries.')
  const context = await authorizedFulfillment(staff,id)
  const result = await mutate(staff.cafeId,async (tx,emit) => {
    const session = await lockSession(tx,staff.cafeId,context.table_session_id)
    const record = (await one<Fulfillment>(tx,'select * from fulfillments where cafe_id=$1 and id=$2 for update',[staff.cafeId,id]))!
    if (driverScoped(staff) && record.driver_id !== staff.id) fail(404,'FULFILLMENT_NOT_FOUND','This delivery is assigned to another driver.')
    const next = input.status ?? record.status
    if (next === record.status && !input.driverId) return record
    if (session.status !== 'active' || ['delivered','collected','cancelled'].includes(record.status)) fail(409,'FULFILLMENT_CLOSED','This fulfillment is complete.')
    if (input.driverId) {
      if (record.channel !== 'delivery' || !['queued','failed'].includes(record.status)) fail(409,'DRIVER_UNAVAILABLE','This order cannot be assigned now.')
      if (!await one(tx,"select id from cafe_memberships where cafe_id=$1 and id=$2 and role='delivery' and active",[staff.cafeId,input.driverId])) {
        fail(404,'DRIVER_NOT_FOUND','Choose an active delivery employee.')
      }
    }
    if (input.status && next !== record.status) {
      const transitions: Record<string,string[]> = { queued: ['out_for_delivery','collected','cancelled'], out_for_delivery: ['delivered','failed'], failed: ['queued','cancelled'] }
      if (!transitions[record.status]?.includes(next)) fail(409,'FULFILLMENT_CONFLICT','This order is at another fulfillment step.')
      if ((next === 'out_for_delivery' || next === 'delivered') && (record.channel !== 'delivery' || !(input.driverId || record.driver_id))) fail(409,'DRIVER_REQUIRED','Assign a delivery employee first.')
      if (next === 'collected' && record.channel === 'delivery') fail(409,'DELIVERY_REQUIRED','Mark this order delivered after handoff.')
      if (['failed','cancelled'].includes(next) && !input.reason) fail(400,'REASON_REQUIRED','Enter a reason for this status.')
      if (['out_for_delivery','delivered','collected'].includes(next)) {
        const order = await one<{ status: string }>(tx,'select status from orders where cafe_id=$1 and table_session_id=$2 for update',[staff.cafeId,session.id])
        if (order?.status !== 'ready') fail(409,'ORDER_NOT_READY','The kitchen has not finished this order.')
      }
      if (next === 'delivered' || next === 'collected') {
        await tx.query("update orders set status='served',updated_at=now() where cafe_id=$1 and table_session_id=$2 and status='ready'",[staff.cafeId,session.id])
      }
      if (next === 'cancelled') {
        const order = await one<{ id: string; status: string }>(tx,'select id,status from orders where cafe_id=$1 and table_session_id=$2 for update',[staff.cafeId,session.id])
        if (order && !['cancelled','rejected'].includes(order.status)) fail(409,'ORDER_STILL_ACTIVE','Cancel the active ticket in Live Orders before closing fulfillment.')
        await tx.query("update table_sessions set status='closed',closed_at=now() where cafe_id=$1 and id=$2",[staff.cafeId,session.id])
      }
    }
    const updated = await one(tx,`update fulfillments set status=$3,driver_id=coalesce($4,driver_id),status_reason=$5,updated_at=now(),
      completed_at=case when $3 in ('delivered','collected','cancelled') then now() else null end where cafe_id=$1 and id=$2 returning *`,
    [staff.cafeId,id,next,input.driverId ?? null,input.reason ?? null])
    await audit(tx,staff,`fulfillment.${next}`,id)
    await emit(`fulfillment.${next}`,id,session.id)
    return updated
  })
  res.json(json(result))
})

fulfillmentRouter.post('/fulfillment/:id/payment',rateLimit(25,60_000),async (req,res) => {
  const staff = remoteStaff(await getStaff(req))
  if (staff.role === 'waiter') fail(403,'FORBIDDEN','A cashier or the assigned driver can record collection.')
  const fulfillment = await authorizedFulfillment(staff,uuid.parse(req.params.id))
  if (!['delivered','collected'].includes(fulfillment.status)) fail(409,'HANDOFF_REQUIRED','Confirm the handoff before collecting payment.')
  const input = paymentInput.parse(req.body)
  if (driverScoped(staff) && (input.method !== 'cash' || input.amount !== undefined)) fail(400,'COD_ONLY','Drivers can record the outstanding cash balance only.')
  res.status(201).json(json(await recordPayment(staff,fulfillment.table_session_id,input)))
})

fulfillmentRouter.post('/fulfillment/orders',rateLimit(30,60_000),async (req,res) => {
  const staff = await getStaff(req,'floor')
  const input = orderInput.extend({ channel: directChannel, fulfillment: fulfillmentInput.optional(), customerId: uuid.optional() }).parse(req.body)
  const existing = await one<{ id: string; table_session_id: string | null; customer_id: string | null }>(db,
    'select id,table_session_id,customer_id from orders where cafe_id=$1 and idempotency_key=$2',[staff.cafeId,input.idempotencyKey])
  if (existing?.table_session_id) {
    const session = await one<{channel:string}>(db,'select channel from table_sessions where cafe_id=$1 and id=$2',[staff.cafeId,existing.table_session_id])
    if (session?.channel !== input.channel || (input.customerId ?? null) !== existing.customer_id) fail(409,'ORDER_KEY_IN_USE','This order reference is already in use.')
    res.json(json(await placeOrder(staff.cafeId,null,existing.table_session_id,input.customerId ?? null,input,staff,input.fulfillment)))
    return
  }
  const cafe = await getCafe(db,staff.cafeId)
  if (!canUseChannel(cafe.settings,input.channel)) fail(409,'ORDER_CHANNEL_DISABLED','Enable this order type in settings first.')
  const session = await one<{ id:string;channel:string }>(db,`insert into table_sessions(cafe_id,channel,external_key) values($1,$2,$3)
    on conflict(cafe_id,external_key) where external_key is not null do update set external_key=excluded.external_key returning id,channel`,
  [staff.cafeId,input.channel,`counter:${input.idempotencyKey}`])
  if (session?.channel !== input.channel) fail(409,'ORDER_KEY_IN_USE','This order reference is already in use.')
  res.status(201).json(json(await placeOrder(staff.cafeId,null,session.id,input.customerId ?? null,input,staff,input.fulfillment)))
})

fulfillmentRouter.get('/fulfillment/:id/bill',async (req,res) => {
  const staff=remoteStaff(await getStaff(req))
  const item=await authorizedFulfillment(staff,uuid.parse(req.params.id))
  res.json(json(await getBill(db,staff.cafeId,item.table_session_id)))
})

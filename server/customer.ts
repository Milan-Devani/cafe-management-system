import { Router } from 'express'
import PDFDocument from 'pdfkit'
import { z } from 'zod'
import { getGuest, safeCustomer } from './auth.js'
import { demo, mockOtp } from './config.js'
import { db } from './data.js'
import { mutate } from './events.js'
import { fail, json, one, qrText, rateLimit, uuid } from './http.js'
import { orderInput, placeOrder } from './operations.js'
import { activeSession, getBill, getCafe, getPublicCafe, getQr, listOrderSql, listRequestsSql, publicCafe, type Customer, type Session, type Table } from './queries.js'
import { canUseChannel, directChannel, fulfillmentInput, matchZone, postalCodeInput, slugInput } from './fulfillment-data.js'

export const publicRoutes = Router()
export const customerRoutes = Router()

function serviceTypes(cafeId: string) {
  return db.query('select id,name,icon,sort_order,active from service_request_types where cafe_id=$1 and active order by sort_order,name', [cafeId])
}

publicRoutes.get('/menu', async (req, res) => {
  const input = z.object({ qr: qrText.optional(), cafe: z.string().trim().min(1).max(100).optional() }).parse(req.query)
  const table = input.qr ? await getQr(db, input.qr) : null
  const cafe = table ? await getCafe(db, table.cafe_id) : await getPublicCafe(input.cafe)
  const [categoryData, itemData, session, types] = await Promise.all([
    db.query('select id,name,sort_order,active from menu_categories where cafe_id=$1 and active order by sort_order,name', [cafe.id]),
    db.query(`select m.id,m.category_id,m.name,m.description,m.price,m.image_url,m.dietary,m.allergens,m.prep_minutes,
      m.featured,m.available,m.variants,m.addons from menu_items m join menu_categories c on (c.cafe_id,c.id)=(m.cafe_id,m.category_id)
      where m.cafe_id=$1 and c.active order by c.sort_order,m.featured desc,m.name`, [cafe.id]),
    table ? activeSession(db, cafe.id, table.id) : null,
    serviceTypes(cafe.id),
  ])
  res.set('Cache-Control', 'public, max-age=0, must-revalidate')
  res.json(json({ cafe: publicCafe(cafe), table, session: session || null, categories: categoryData.rows,
    items: itemData.rows, serviceTypes: types.rows, demo: demo && mockOtp }))
})

publicRoutes.get('/table/validate', async (req, res) => {
  const table = await getQr(db, qrText.parse(req.query.qr))
  res.json(json({ table, session: await activeSession(db, table.cafe_id, table.id) || null }))
})

publicRoutes.get('/delivery-quote', rateLimit(40,60_000), async (req,res) => {
  const { cafe: slug, postalCode } = z.object({ cafe: slugInput,postalCode: postalCodeInput }).parse(req.query)
  const cafe = await getPublicCafe(slug)
  if (!canUseChannel(cafe.settings,'delivery')) fail(409,'ORDER_CHANNEL_DISABLED','Delivery is unavailable.')
  const zone = await matchZone(db,cafe.id,postalCode)
  if (!zone) fail(422,'ZONE_UNAVAILABLE','This address is outside the delivery area.')
  res.json(json({ name: zone.name, fee: zone.fee, minimumOrder: zone.minimum_order }))
})

customerRoutes.get('/orders', async (req, res) => {
  const guest = await getGuest(req)
  const session = await one<Session>(db, 'select * from table_sessions where cafe_id=$1 and id=$2', [guest.cafeId, guest.sessionId])
  if (!session) fail(404, 'SESSION_NOT_FOUND', 'This dining session could not be found.')
  if (req.query.qr) {
    const table = await getQr(db, qrText.parse(req.query.qr))
    if (table.cafe_id !== guest.cafeId || table.id !== session.table_id) fail(403, 'WRONG_TABLE', 'Verify at this table before viewing its orders.')
  }
  const activeCafe = await getCafe(db,guest.cafeId)
  if (req.query.channel) {
    const context = z.object({ channel: directChannel, cafe: slugInput }).parse(req.query)
    if (activeCafe.slug !== context.cafe || session.channel !== context.channel) fail(403,'WRONG_CHANNEL','Verify for this café and ordering option.')
  }
  const [table, profile, orders, requests, bill, types, fulfillment] = await Promise.all([
    one<Table>(db, 'select id,number,name,zone,seats,status from cafe_tables where cafe_id=$1 and id=$2', [guest.cafeId, session.table_id]),
    one<Customer>(db, 'select * from customers where cafe_id=$1 and id=$2', [guest.cafeId, guest.id]),
    db.query(`${listOrderSql} and o.table_session_id=$2 and o.customer_id=$3 order by o.created_at desc limit 200`, [
      guest.cafeId, guest.sessionId, guest.id,
    ]),
    db.query(`${listRequestsSql} and r.table_session_id=$2 and r.customer_id=$3 order by r.created_at desc limit 200`, [
      guest.cafeId, guest.sessionId, guest.id,
    ]),
    getBill(db, guest.cafeId, guest.sessionId),
    serviceTypes(guest.cafeId),
    one(db,`select channel,status,customer_address,postal_code,pickup_at,status_reason from fulfillments
      where cafe_id=$1 and table_session_id=$2`, [guest.cafeId,guest.sessionId]),
  ])
  res.json(json({ cafe: publicCafe(activeCafe), table, session, customer: profile ? safeCustomer(profile) : null,
    orders: orders.rows, requests: requests.rows, bill, serviceTypes: types.rows, fulfillment }))
})

customerRoutes.post('/orders', rateLimit(40, 60_000), async (req, res) => {
  const guest = await getGuest(req)
  const input = orderInput.extend({ qr: qrText.optional(), channel: directChannel.optional(), cafe: slugInput.optional(), fulfillment: fulfillmentInput.optional() })
    .refine((data) => Boolean(data.qr) !== Boolean(data.channel && data.cafe),'Select a table, pickup or delivery.').parse(req.body)
  const table = input.qr ? await getQr(db,input.qr) : undefined
  if (table && table.cafe_id !== guest.cafeId) fail(403, 'WRONG_TABLE', 'Verify at this table before ordering.')
  if (!table) {
    const cafe = await getCafe(db,guest.cafeId)
    const session = await one<Session>(db,'select * from table_sessions where cafe_id=$1 and id=$2',[guest.cafeId,guest.sessionId])
    if (session?.channel !== input.channel || cafe.slug !== input.cafe) fail(403,'WRONG_CHANNEL','Verify for this café and ordering option.')
  }
  const order = await placeOrder(guest.cafeId, table?.id ?? null, guest.sessionId, guest.id, input,undefined,input.fulfillment)
  res.status(201).json(json(order))
})

customerRoutes.get('/profile', async (req, res) => {
  const guest = await getGuest(req)
  const profile = await one<Customer>(db, 'select * from customers where cafe_id=$1 and id=$2', [guest.cafeId, guest.id])
  if (!profile) fail(404, 'CUSTOMER_NOT_FOUND', 'This profile could not be found.')
  res.json(json(safeCustomer(profile)))
})

customerRoutes.patch('/profile', async (req, res) => {
  const guest = await getGuest(req)
  const input = z.object({
    name: z.string().trim().min(2).max(100).optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
    marketingConsent: z.boolean().optional(),
  }).parse(req.body)
  const profile = await one<Customer>(db, `update customers set name=coalesce($3,name),email=case when $5 then $4 else email end,
    marketing_consent=coalesce($6,marketing_consent) where cafe_id=$1 and id=$2 returning *`, [
    guest.cafeId, guest.id, input.name || null, input.email || null, input.email !== undefined, input.marketingConsent ?? null,
  ])
  if (!profile) fail(404, 'CUSTOMER_NOT_FOUND', 'This profile could not be found.')
  res.json(json(safeCustomer(profile)))
})

customerRoutes.get('/loyalty', async (req, res) => {
  const guest = await getGuest(req)
  const [profile, ledger] = await Promise.all([
    one<Pick<Customer, 'points' | 'visits'>>(db, 'select points,visits from customers where cafe_id=$1 and id=$2', [guest.cafeId, guest.id]),
    db.query('select id,points,reason,created_at from loyalty_transactions where cafe_id=$1 and customer_id=$2 order by created_at desc limit 100', [
      guest.cafeId, guest.id,
    ]),
  ])
  res.json(json({ ...profile, ledger: ledger.rows }))
})

customerRoutes.get('/rewards', async (req, res) => {
  const guest = await getGuest(req)
  const result = await db.query(`select r.id,r.name,r.menu_item_id,r.min_visits,r.min_spend,r.expires_at,m.name item_name from complimentary_rules r
    join customers c on c.cafe_id=r.cafe_id and c.id=$2 join menu_items m on (m.cafe_id,m.id)=(r.cafe_id,r.menu_item_id)
    where r.cafe_id=$1 and r.enabled and m.available and (r.expires_at is null or r.expires_at>now())
    and r.min_visits<=c.visits and r.min_spend<=(select coalesce(sum(total),0) from orders
      where cafe_id=$1 and customer_id=$2 and status='completed')
    and not exists (select 1 from reward_redemptions d where d.cafe_id=r.cafe_id and d.rule_id=r.id and d.customer_id=$2)
    order by r.created_at limit 100`, [guest.cafeId, guest.id])
  res.json(json(result.rows))
})

customerRoutes.post('/requests', rateLimit(25, 60_000), async (req, res) => {
  const guest = await getGuest(req)
  const input = z.object({ qr: qrText, typeId: uuid, notes: z.string().trim().max(300).optional() }).parse(req.body)
  const table = await getQr(db, input.qr)
  if (table.cafe_id !== guest.cafeId) fail(403, 'WRONG_TABLE', 'Verify at this table before requesting service.')
  const result = await mutate(guest.cafeId, async (tx, emit) => {
    const session = await activeSession(tx, guest.cafeId, table.id, true)
    if (!session || session.id !== guest.sessionId) fail(409, 'SESSION_CLOSED', 'This dining session is no longer open.')
    const hasOrdered = await one(tx, `select id from orders where cafe_id=$1 and table_session_id=$2 and customer_id=$3
      and status not in ('cancelled','rejected') limit 1`, [guest.cafeId, guest.sessionId, guest.id])
    if (!hasOrdered) fail(409, 'ORDER_REQUIRED', 'Place an order before requesting service.')
    const type = await one<{ id: string; name: string }>(tx, 'select id,name from service_request_types where cafe_id=$1 and id=$2 and active', [
      guest.cafeId, input.typeId,
    ])
    if (!type) fail(404, 'REQUEST_TYPE_UNAVAILABLE', 'This assistance option is unavailable.')
    const existing = await one(tx, `select id,type,type_id,status,notes,created_at,completed_at from service_requests
      where cafe_id=$1 and table_session_id=$2 and customer_id=$3 and type_id=$4
        and (status not in ('completed','cancelled','declined') or created_at>now()-interval '60 seconds')
      order by created_at desc limit 1`, [guest.cafeId, guest.sessionId, guest.id, type.id])
    if (existing) return existing
    const request = await one<{ id: string }>(tx, `insert into service_requests
      (cafe_id,table_session_id,table_id,customer_id,type,type_id,notes) values($1,$2,$3,$4,$5,$6,$7)
      returning id,type,type_id,status,notes,created_at,completed_at`, [
      guest.cafeId, session.id, table.id, guest.id, type.name, type.id, input.notes || '',
    ])
    await tx.query(`insert into notifications (cafe_id,title,message,type) values ($1,$2,$3,'service.request.created')`, [
      guest.cafeId, type.name, `${table.name} requested assistance.`,
    ])
    await emit('service.request.created', request!.id, session.id)
    return request
  })
  res.status(201).json(json(result))
})

customerRoutes.post('/bill', rateLimit(25, 60_000), async (req, res) => {
  const guest = await getGuest(req)
  const { qr } = z.object({ qr: qrText }).parse(req.body)
  const table = await getQr(db, qr)
  if (table.cafe_id !== guest.cafeId) fail(403, 'WRONG_TABLE', 'Verify at this table before requesting a bill.')
  const result = await mutate(guest.cafeId, async (tx, emit) => {
    const session = await activeSession(tx, guest.cafeId, table.id, true)
    if (!session || session.id !== guest.sessionId) fail(409, 'SESSION_CLOSED', 'This dining session is no longer open.')
    const bill = await getBill(tx, guest.cafeId, session.id)
    if (!bill.order_count) fail(409, 'ORDER_REQUIRED', 'Place an order before requesting a bill.')
    if (!session.bill_requested_at && bill.status !== 'paid') {
      await tx.query("update table_sessions set bill_requested_at=now(),bill_alert_status='pending' where cafe_id=$1 and id=$2", [guest.cafeId, session.id])
      await tx.query(`insert into notifications (cafe_id,title,message,type) values ($1,'Bill requested',$2,'table.bill.requested')`, [
        guest.cafeId, `${table.name} has requested the bill.`,
      ])
      await emit('table.bill.requested', table.id, session.id)
    }
    return bill
  })
  res.json(json(result))
})

customerRoutes.post('/feedback', async (req, res) => {
  const guest = await getGuest(req)
  const input = z.object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().max(1000).optional(),
  }).parse(req.body)
  const feedback = await mutate(guest.cafeId, async (tx, emit) => {
    const visit = await one(tx, `select id from customer_visits where cafe_id=$1 and table_session_id=$2 and customer_id=$3 
      and completed_at is not null`, [guest.cafeId, guest.sessionId, guest.id])
    if (!visit) fail(409, 'VISIT_INCOMPLETE', 'Complete payment before leaving feedback.')
    const row = await one<{ id: string }>(tx, `insert into feedback(cafe_id,customer_id,table_session_id,rating,comment)
      values ($1,$2,$3,$4,$5) on conflict (cafe_id,customer_id,table_session_id) do update set rating=excluded.rating,
      comment=excluded.comment returning id,rating,comment,created_at`, [
      guest.cafeId, guest.id, guest.sessionId, input.rating, input.comment || '',
    ])
    await emit('feedback.updated', row!.id)
    return row
  })
  res.status(201).json(json(feedback))
})

customerRoutes.get('/receipt', async (req, res) => {
  const guest = await getGuest(req)
  const invoice = await one<{ number: string; subtotal: number; tax: number; discount: number; total: number; created_at: Date }>(db,
    `select number,subtotal,tax,discount,total,created_at from invoices where cafe_id=$1 and table_session_id=$2 and status='paid'
    and exists (select 1 from customer_visits where cafe_id=$1 and table_session_id=$2 and customer_id=$3 and completed_at is not null)`, [
      guest.cafeId, guest.sessionId, guest.id,
    ])
  if (!invoice) fail(409, 'PAYMENT_REQUIRED', 'Your receipt will be available after payment.')
  const [cafe, entries, fees] = await Promise.all([
    getCafe(db, guest.cafeId),
    db.query<{ quantity: number; name: string; unit_price: number }>(`select i.name,i.quantity,i.unit_price from order_items i
      join orders o on (o.cafe_id,o.id)=(i.cafe_id,i.order_id) where o.cafe_id=$1 and o.table_session_id=$2 and o.status='completed'
      order by o.created_at,i.created_at`, [guest.cafeId, guest.sessionId]),
    one<{ fees: number }>(db,`select coalesce(sum(fulfillment_fee),0)::int fees from orders
      where cafe_id=$1 and table_session_id=$2 and status='completed'`,[guest.cafeId,guest.sessionId]),
  ])
  const amount = (value: number) => `${cafe.currency} ${(value / 100).toFixed(2)}`
  const doc = new PDFDocument({ layout: 'portrait', size: 'A5', margin: 32 })
  res.type('application/pdf').attachment(`${invoice.number}.pdf`)
  doc.pipe(res)
  doc.fontSize(24).text(cafe.name).moveDown(0.5)
  if (typeof cafe.settings.address === 'string') doc.fontSize(10).text(cafe.settings.address)
  if (typeof cafe.settings.gstin === 'string' && cafe.settings.gstin) doc.fontSize(10).text(`GSTIN ${cafe.settings.gstin}`)
  doc.fontSize(12).text(`Receipt ${invoice.number}`)
  doc.fontSize(10).text(new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: cafe.timezone })
    .format(new Date(invoice.created_at))).moveDown()
  for (const entry of entries.rows) {
    doc.text(`${entry.quantity} × ${entry.name}`)
    doc.text(amount(entry.quantity * entry.unit_price), { align: 'right' }).moveDown(0.3)
  }
  if (fees?.fees) doc.text(`Delivery fee ${amount(fees.fees)}`, { align: 'right' })
  doc.moveDown().text(`Subtotal ${amount(invoice.subtotal)}`, { align: 'right' })
  if (invoice.discount) doc.text(`Discount ${amount(invoice.discount)}`, { align: 'right' })
  if (invoice.tax) doc.text(`Tax ${amount(invoice.tax)}`, { align: 'right' })
  doc.fontSize(16).text(`Paid ${amount(invoice.total)}`, { align: 'right' }).moveDown()
  doc.fontSize(10).text('Thank you for visiting!', { align: 'center' })
  doc.end()
})

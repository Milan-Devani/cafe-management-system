import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { getStaff } from './auth.js'
import { demo, serviceClient } from './config.js'
import { db } from './data.js'
import { audit, mutate } from './events.js'
import { fail, json, limit, money, offset, one, uuid } from './http.js'
import { getCafe, listOrderSql, listRequestsSql, listTableSql, type Cafe, type Customer } from './queries.js'

export const admin = Router()
const scope = z.object({ days: z.coerce.number().int().min(1).max(366).default(7) })
const searchScope = z.object({ search: z.string().trim().max(120).default(''), limit, offset })

async function summary(cafe: Cafe, days: number) {
  const params = [cafe.id, cafe.timezone, days]
  const [metrics, trend, topItems, payments, costs] = await Promise.all([
    one(db, `select
      (select coalesce(sum(amount),0)::int from payments where cafe_id=$1 and status='completed' and timezone($2,created_at)::date
        >=timezone($2,now())::date-($3::int-1)) revenue,
      (select count(*)::int from orders where cafe_id=$1 and status not in ('cancelled','rejected') and timezone($2,created_at)::date
        >=timezone($2,now())::date-($3::int-1)) orders,
      (select count(*)::int from table_sessions where cafe_id=$1 and status='active' and channel='dine_in') active_tables,
      (select count(*)::int from customers where cafe_id=$1) customers,
      (select count(*)::int from orders where cafe_id=$1 and status in ('new','accepted','preparing','ready','served')) unpaid_orders,
      (select coalesce(avg(total),0)::int from orders where cafe_id=$1 and status='completed' and timezone($2,updated_at)::date
        >=timezone($2,now())::date-($3::int-1)) average_order`, params),
    db.query(`with dates as (
      select (timezone($2,now())::date-n)::date as service_date from generate_series(0,$3::int-1) n
    ), sales as (
      select timezone($2,created_at)::date as service_date,sum(amount)::int revenue from payments
      where cafe_id=$1 and status='completed' and timezone($2,created_at)::date>=timezone($2,now())::date-($3::int-1) group by service_date
    ), attendance as (
      select timezone($2,created_at)::date as service_date,count(*)::int orders from orders
      where cafe_id=$1 and status not in ('cancelled','rejected') and timezone($2,created_at)::date>=timezone($2,now())::date-($3::int-1) group by service_date
    ) select to_char(d.service_date,'YYYY-MM-DD') as date,coalesce(s.revenue,0) revenue,coalesce(a.orders,0) orders
      from dates d left join sales s using (service_date) left join attendance a using (service_date) order by d.service_date`, params),
    db.query(`select i.name,sum(i.quantity)::int quantity,sum(i.quantity*i.unit_price)::int revenue
      from order_items i join orders o on (o.cafe_id,o.id)=(i.cafe_id,i.order_id)
      where o.cafe_id=$1 and o.status='completed' and timezone($2,o.created_at)::date>=timezone($2,now())::date-($3::int-1)
      group by i.name order by quantity desc,i.name limit 8`, params),
    db.query(`select method,count(*)::int payments,sum(amount)::int amount from payments
      where cafe_id=$1 and status='completed' and timezone($2,created_at)::date>=timezone($2,now())::date-($3::int-1)
      group by method order by amount desc`, params),
    one(db, `select
      (select coalesce(sum(amount),0)::int from expenses where cafe_id=$1 and timezone($2,spent_at)::date
      >=timezone($2,now())::date-($3::int-1)) expenses,
      (select coalesce(sum((-tr.quantity)*coalesce(tr.unit_cost,v.unit_cost)),0)::int from inventory_transactions tr
      join inventory_items v on (v.cafe_id,v.id)=(tr.cafe_id,tr.inventory_item_id)
      where tr.cafe_id=$1 and tr.order_id is not null and tr.quantity<0 and timezone($2,tr.created_at)::date
      >=timezone($2,now())::date-($3::int-1)) ingredients,
      (select coalesce(sum(tax),0)::int from invoices where cafe_id=$1 and status='paid' and timezone($2,created_at)::date
      >=timezone($2,now())::date-($3::int-1)) tax,
      (select coalesce(sum(discount),0)::int from invoices where cafe_id=$1 and status='paid' and timezone($2,created_at)::date
      >=timezone($2,now())::date-($3::int-1)) discounts,
      (select coalesce(sum(amount),0)::int from payment_refunds where cafe_id=$1 and status='completed' and timezone($2,completed_at)::date
      >=timezone($2,now())::date-($3::int-1)) refunds,
      (select coalesce(sum(amount),0)::int from manual_income where cafe_id=$1 and earned_at
      >=timezone($2,now())::date-($3::int-1)) other_income`, params),
  ])
  return { metrics, revenueTrend: trend.rows, topItems: topItems.rows, paymentMethods: payments.rows, costs }
}

admin.get('/dashboard', async (req, res) => {
  const staff = await getStaff(req, 'dashboard')
  const { days } = scope.parse(req.query)
  const cafe = await getCafe(db, staff.cafeId)
  const [totals, orders, tables, requests] = await Promise.all([
    summary(cafe, days),
    db.query(`${listOrderSql} order by o.created_at desc limit 15`, [staff.cafeId]),
    db.query(`${listTableSql} order by t.number limit 100`, [staff.cafeId]),
    db.query(`${listRequestsSql} and r.status not in ('completed','cancelled','declined') order by r.created_at desc limit 20`, [staff.cafeId]),
  ])
  res.json(json({ cafe, ...totals, orders: orders.rows, tables: tables.rows, requests: requests.rows }))
})

admin.get('/reports', async (req, res) => {
  const staff = await getStaff(req, 'finance')
  const { days } = scope.parse(req.query)
  const cafe = await getCafe(db, staff.cafeId)
  const [totals, expenseCategories, sources, customers] = await Promise.all([
    summary(cafe, days),
    db.query(`select category,sum(amount)::int amount from expenses where cafe_id=$1 and timezone($2,spent_at)::date
      >=timezone($2,now())::date-($3::int-1) group by category order by amount desc`, [staff.cafeId, cafe.timezone, days]),
    db.query(`select source,count(*)::int orders,sum(total)::int amount from orders where cafe_id=$1 and status='completed'
      and timezone($2,created_at)::date>=timezone($2,now())::date-($3::int-1) group by source order by amount desc`,
    [staff.cafeId, cafe.timezone, days]),
    one(db, `select count(*)::int customers,
      count(*) filter (where visits=1)::int new_customers,
      count(*) filter (where visits>=2)::int returning_customers,
      count(*) filter (where visits>=1 and last_visit_at<now()-($2::int*interval '1 day'))::int inactive_customers,
      coalesce(sum(points),0)::int outstanding_points from customers where cafe_id=$1`, [
      staff.cafeId, typeof cafe.settings.inactivityDays === 'number' ? cafe.settings.inactivityDays : 30,
    ]),
  ])
  if (req.query.format === 'csv') {
    const rows = [['Date', 'Confirmed revenue (minor units)', 'Orders'], ...totals.revenueTrend.map((row) => [row.date, row.revenue, row.orders])]
    res.type('text/csv').attachment('sales.csv').send(rows.map((row) => row.join(',')).join('\r\n'))
    return
  }
  res.json(json({ ...totals, expenseCategories: expenseCategories.rows, sources: sources.rows, customers }))
})

admin.get('/customers', async (req, res) => {
  const staff = await getStaff(req, 'customers')
  const { search, limit: count, offset: start } = searchScope.parse(req.query)
  const rows = await db.query(`select c.id,c.name,c.phone,c.email,c.marketing_consent,c.points,c.visits,c.last_visit_at,c.created_at,
      (select count(*)::int from orders where cafe_id=c.cafe_id and customer_id=c.id) total_orders,
      (select coalesce(sum(total),0)::int from orders where cafe_id=c.cafe_id and customer_id=c.id and status='completed') total_spending
    from customers c where c.cafe_id=$1 and (c.name ilike '%'||$2||'%' or c.phone ilike '%'||$2||'%'
       or coalesce(c.email,'') ilike '%'||$2||'%') order by c.last_visit_at desc nulls last,c.name limit $3 offset $4`, [staff.cafeId, search, count, start])
  res.json(json(rows.rows))
})

admin.get('/customers/:id', async (req, res) => {
  const staff = await getStaff(req, 'customers')
  const id = uuid.parse(req.params.id)
  const profile = await one<Customer>(db, 'select * from customers where cafe_id=$1 and id=$2', [staff.cafeId, id])
  if (!profile) fail(404, 'CUSTOMER_NOT_FOUND', 'This profile could not be found.')
  const [orders, visits, ledger, feedback] = await Promise.all([
    db.query(`${listOrderSql} and o.customer_id=$2 order by o.created_at desc limit 100`, [staff.cafeId, id]),
    db.query('select * from customer_visits where cafe_id=$1 and customer_id=$2 order by created_at desc limit 100', [staff.cafeId, id]),
    db.query('select * from loyalty_transactions where cafe_id=$1 and customer_id=$2 order by created_at desc limit 100', [staff.cafeId, id]),
    db.query('select * from feedback where cafe_id=$1 and customer_id=$2 order by created_at desc limit 100', [staff.cafeId, id]),
  ])
  res.json(json({ profile, orders: orders.rows, visits: visits.rows, ledger: ledger.rows, feedback: feedback.rows }))
})

admin.post('/customers/:id/points', async (req, res) => {
  const staff = await getStaff(req, 'customers')
  const id = uuid.parse(req.params.id)
  const { points, reason } = z.object({ points: z.number().int().min(-100_000).max(100_000).refine(Boolean),
    reason: z.string().trim().min(3).max(240) }).parse(req.body)
  const result = await mutate(staff.cafeId, async (tx, emit) => {
    const profile = await one(tx, 'update customers set points=points+$3 where cafe_id=$1 and id=$2 and points+$3>=0 returning id,points', [
      staff.cafeId, id, points,
    ])
    if (!profile) fail(409, 'POINT_ADJUSTMENT_UNAVAILABLE', 'Check the customer or reduce the number of points removed.')
    await tx.query(`insert into loyalty_transactions (cafe_id,customer_id,points,reason,idempotency_key) values ($1,$2,$3,$4,$5)`, [
      staff.cafeId, id, points, reason, `manual:${randomUUID()}`,
    ])
    await audit(tx, staff, 'loyalty.adjustment', id, { points, reason })
    await emit('loyalty.points.updated', id)
    return profile
  })
  res.json(json(result))
})

admin.get('/notifications', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const { limit: count, offset: start } = searchScope.parse(req.query)
  const notifications = await db.query('select id,title,message,type,created_at,read_at from notifications where cafe_id=$1 order by created_at desc limit $2 offset $3', [
    staff.cafeId, count, start,
  ])
  res.json(json(notifications.rows))
})

admin.post('/notifications/read-all', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  await db.query('update notifications set read_at=now() where cafe_id=$1 and read_at is null', [staff.cafeId])
  res.status(204).end()
})

admin.patch('/notifications/:id', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const id = uuid.parse(req.params.id)
  const row = await one(db, 'update notifications set read_at=coalesce(read_at,now()) where cafe_id=$1 and id=$2 returning id,read_at', [staff.cafeId, id])
  if (!row) fail(404, 'NOTIFICATION_NOT_FOUND', 'This notification could not be found.')
  res.json(json(row))
})

const settingsSchema = z.object({
  primaryColor: z.string().regex(/^#[a-fA-F0-9]{6}$/).optional(),
  phoneNumber: z.string().trim().max(50).optional(),
  address: z.string().trim().max(500).optional(),
  welcomeMessage: z.string().trim().max(240).optional(),
  gstin: z.string().trim().max(40).optional(),
  taxRegistrationNumber: z.string().trim().max(40).optional(),
  emailRequired: z.boolean().optional(),
  loyaltyEnabled: z.boolean().optional(),
  pointsPerHundred: z.number().int().min(0).max(1000).optional(),
  pointValue: money.max(10000).optional(),
  partialPayments: z.boolean().optional(),
  onlinePaymentProvider: z.enum(['disabled','razorpay','cashfree']).optional(),
  takeawayEnabled: z.boolean().optional(),
  deliveryEnabled: z.boolean().optional(),
  inventoryDeductionStage: z.enum(['accepted', 'preparing', 'ready']).optional(),
  reactivationEnabled: z.boolean().optional(),
  inactivityDays: z.number().int().min(1).max(730).optional(),
})

admin.get('/settings', async (req, res) => {
  const staff = await getStaff(req, 'dashboard')
  res.json(json(await getCafe(db, staff.cafeId)))
})

admin.patch('/settings', async (req, res) => {
  const staff = await getStaff(req, 'admin')
  const input = z.object({
    name: z.string().trim().min(1).max(125).optional(),
    description: z.string().trim().max(600).optional(),
    currency: z.enum(['INR', 'USD', 'EUR', 'GBP']).optional(),
    timezone: z.string().trim().max(100).refine((value) => {
      try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
    }).optional(),
    taxBps: z.number().int().min(0).max(10000).optional(),
    logoUrl: z.url({ protocol: /^https$/ }).nullable().optional(),
    settings: settingsSchema.optional(),
  }).parse(req.body)
  const result = await mutate(staff.cafeId, async (tx, emit) => {
    await tx.query(`update cafes set name=coalesce($2,name),description=coalesce($3,description),
      currency=coalesce($4,currency),timezone=coalesce($5,timezone),tax_bps=coalesce($6,tax_bps),
      logo_url=case when $8 then $7 else logo_url end where id=$1`, [
      staff.cafeId, input.name ?? null, input.description ?? null, input.currency ?? null, input.timezone ?? null,
      input.taxBps ?? null, input.logoUrl ?? null, input.logoUrl !== undefined,
    ])
    if (input.settings) await tx.query(`insert into cafe_settings(cafe_id,settings) values ($1,$2)
      on conflict (cafe_id) do update set settings=cafe_settings.settings||excluded.settings`, [staff.cafeId, JSON.stringify(input.settings)])
    await audit(tx, staff, 'cafe.settings.updated', staff.cafeId, { fields: Object.keys(input) })
    await emit('cafe.settings.updated', staff.cafeId)
    return getCafe(tx, staff.cafeId)
  })
  res.json(json(result))
})

const staffRole = z.enum(['owner', 'manager', 'kitchen', 'chef', 'waiter', 'cashier', 'accountant', 'inventory', 'delivery', 'marketing'])
const staffList = 'select id,name,email,role,active,created_at from cafe_memberships where cafe_id=$1'
admin.get('/staff', async (req, res) => {
  const staff = await getStaff(req, 'admin')
  const rows = await db.query(`${staffList} order by name limit 250`, [staff.cafeId])
  res.json(json(rows.rows))
})

admin.post('/staff', async (req, res) => {
  const staff = await getStaff(req, 'admin')
  const input = z.object({ name: z.string().trim().min(2).max(100), email: z.email().max(254).transform((email) => email.toLowerCase()),
    role: staffRole, password: z.string().min(8).max(256).optional() }).parse(req.body)
  if (demo) fail(503, 'STAFF_SETUP_REQUIRES_HOSTED_AUTH', 'Switch to hosted authentication to invite additional staff.')
  const client = serviceClient()
  if (!client) fail(503, 'AUTH_UNAVAILABLE', 'Staff invitations require an authorized authentication provider.')
  const existing = await one(db, 'select id from cafe_memberships where cafe_id=$1 and email=$2', [staff.cafeId, input.email])
  if (existing) fail(409, 'STAFF_EXISTS', 'This person is already part of your café.')
  const { data, error } = input.password
    ? await client.auth.admin.createUser({ email: input.email, password: input.password, email_confirm: true, user_metadata: { name: input.name } })
    : await client.auth.admin.inviteUserByEmail(input.email, { data: { name: input.name } })
  if (error || !data.user) fail(502, 'STAFF_CREATE_FAILED', 'The staff account could not be created. Check whether this email already has a Supabase account.')
  const staffUserId = data.user.id
  let result
  try {
    result = await mutate(staff.cafeId, async (tx, emit) => {
      const row = await one<{ id: string }>(tx, `insert into cafe_memberships(cafe_id,user_id,email,name,role)
        values ($1,$2,$3,$4,$5) returning id,name,email,role,active,created_at`, [
        staff.cafeId, staffUserId, input.email, input.name, input.role,
      ])
      await audit(tx, staff, input.password ? 'staff.created' : 'staff.invited', row!.id)
      await emit('staff.updated', row!.id)
      return row
    })
  } catch (failure) {
    const { error: cleanupError } = await client.auth.admin.deleteUser(staffUserId)
    if (cleanupError) console.error('Failed to remove staff account after membership creation failed', { code: cleanupError.code })
    throw failure
  }
  res.status(201).json(json(result))
})

admin.patch('/staff/:id', async (req, res) => {
  const staff = await getStaff(req, 'admin')
  const id = uuid.parse(req.params.id)
  const input = z.object({ name: z.string().trim().min(2).max(100).optional(), role: staffRole.optional(), active: z.boolean().optional() }).parse(req.body)
  if (id === staff.id && (input.active === false || (input.role && input.role !== 'owner'))) {
    fail(409, 'OWNER_PROTECTED', 'Use another authorized owner account to change this owner’s access.')
  }
  const result = await mutate(staff.cafeId, async (tx, emit) => {
    const row = await one(tx, `update cafe_memberships set name=coalesce($3,name),role=coalesce($4,role),active=coalesce($5,active)
      where cafe_id=$1 and id=$2 returning id,name,email,role,active,created_at`, [
      staff.cafeId, id, input.name ?? null, input.role ?? null, input.active ?? null,
    ])
    if (!row) fail(404, 'STAFF_NOT_FOUND', 'This staff member could not be found.')
    if (input.active === false) await tx.query('delete from staff_sessions where cafe_id=$1 and staff_id=$2', [staff.cafeId, id])
    await audit(tx, staff, 'staff.updated', id)
    await emit('staff.updated', id)
    return row
  })
  res.json(json(result))
})

admin.get('/payments', async (req, res) => {
  const staff = await getStaff(req, 'finance')
  const { limit: count, offset: start } = searchScope.parse(req.query)
  const result = await db.query(`select p.id,p.amount,p.method,p.status,p.reference,p.created_at,i.number,
    (select coalesce(sum(r.amount),0)::int from payment_refunds r where r.cafe_id=p.cafe_id and r.payment_id=p.id and r.status='completed') refunded,
    (select coalesce(sum(r.amount),0)::int from payment_refunds r where r.cafe_id=p.cafe_id and r.payment_id=p.id and r.status='pending') pending_refunds
    from payments p left join invoices i on (p.cafe_id,p.invoice_id)=(i.cafe_id,i.id)
    where p.cafe_id=$1 order by p.created_at desc limit $2 offset $3`, [staff.cafeId, count, start])
  res.json(json(result.rows))
})

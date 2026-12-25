import { Router, type Request } from 'express'
import { z } from 'zod'
import { allowed, getStaff } from './auth.js'
import { db } from './data.js'
import { audit, mutate } from './events.js'
import { fail, json, one, uuid } from './http.js'

export const staffAlerts = Router()

async function alertStaff(req: Request) {
  const staff = await getStaff(req)
  if (!allowed(staff.role, 'floor') && !allowed(staff.role, 'kitchen')) {
    fail(403, 'FORBIDDEN', 'You do not have permission to manage service alerts.')
  }
  return staff
}

staffAlerts.get('/alerts', async (req, res) => {
  const staff = await alertStaff(req)
  const requests = await db.query(`select r.id,r.type,r.status,r.notes,r.created_at,t.name table_name
    from service_requests r join cafe_tables t on (t.cafe_id,t.id)=(r.cafe_id,r.table_id)
    join table_sessions s on (s.cafe_id,s.id)=(r.cafe_id,r.table_session_id)
    where r.cafe_id=$1 and r.status in ('pending','requested') and s.status='active'
    order by r.created_at asc limit 100`, [staff.cafeId])
  const bills = await db.query(`select s.id,s.bill_requested_at created_at,t.name table_name
    from table_sessions s join cafe_tables t on (t.cafe_id,t.id)=(s.cafe_id,s.table_id)
    where s.cafe_id=$1 and s.status='active' and s.bill_requested_at is not null
      and coalesce(s.bill_alert_status,'pending')='pending'
    order by s.bill_requested_at asc limit 100`, [staff.cafeId])
  const orders = await db.query("select id from orders where cafe_id=$1 and status='new' order by created_at desc limit 100", [staff.cafeId])
  res.json(json({ requests: requests.rows, bills: bills.rows, newOrders: orders.rows }))
})

staffAlerts.patch('/alerts/:kind/:id', async (req, res) => {
  const staff = await alertStaff(req)
  const kind = z.enum(['request', 'bill']).parse(req.params.kind)
  const id = uuid.parse(req.params.id)
  const input = z.object({ decision: z.enum(['approve', 'decline']), createdAt: z.iso.datetime({ offset: true }).optional() }).parse(req.body)
  if (kind === 'bill' && !input.createdAt) fail(400, 'INVALID_INPUT', 'The bill request time is required.')
  const status = input.decision === 'approve' ? 'acknowledged' : 'declined'
  const result = await mutate(staff.cafeId, async (tx, emit) => {
    if (kind === 'request') {
      const row = await one<{ id: string; table_session_id: string }>(tx, `update service_requests set status=$3,
        completed_at=case when $3='declined' then now() else null end
        where cafe_id=$1 and id=$2 and status in ('pending','requested')
        returning id,table_session_id`, [staff.cafeId, id, status])
      if (!row) fail(409, 'ALERT_CHANGED', 'This request has already been handled.')
      await audit(tx, staff, `service.request.${status}`, row.id)
      await emit(`service.request.${status}`, row.id, row.table_session_id)
      return { status }
    }
    const row = await one<{ id: string; table_id: string }>(tx, `update table_sessions
      set bill_alert_status=$3,bill_requested_at=case when $3='declined' then null else bill_requested_at end
      where cafe_id=$1 and id=$2 and status='active' and bill_requested_at is not null
        and coalesce(bill_alert_status,'pending')='pending'
        and date_trunc('milliseconds',bill_requested_at)=$4::timestamptz
      returning id,table_id`, [staff.cafeId, id, status, input.createdAt])
    if (!row) fail(409, 'ALERT_CHANGED', 'This bill request has already been handled.')
    await audit(tx, staff, `table.bill.${status}`, row.id)
    await emit(`table.bill.${status}`, row.table_id, row.id)
    return { status }
  })
  res.json(result)
})

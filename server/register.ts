import { Router } from 'express'
import { z } from 'zod'
import { getStaff } from './auth.js'
import { db,type QueryRunner } from './data.js'
import { audit,mutate } from './events.js'
import { fail,json,money,one } from './http.js'
import { getCafe } from './queries.js'

export const register = Router()
type Totals = { received_cash:number;refunded_cash:number;other_cash_income:number }

async function dailyCash(tx:QueryRunner,cafeId:string,timezone:string,date:string) {
  return (await one<Totals>(tx,`select
    (select coalesce(sum(amount),0)::int from payments where cafe_id=$1 and status='completed' and method='cash'
      and timezone($2,created_at)::date=$3::date) received_cash,
    (select coalesce(sum(r.amount),0)::int from payment_refunds r join payments p on (r.cafe_id,r.payment_id)=(p.cafe_id,p.id)
      where r.cafe_id=$1 and r.status='completed' and p.method='cash' and timezone($2,r.completed_at)::date=$3::date) refunded_cash,
    (select coalesce(sum(amount),0)::int from manual_income where cafe_id=$1 and method='cash' and earned_at=$3::date) other_cash_income`,
  [cafeId,timezone,date]))!
}

register.get('/cash-register',async (req,res) => {
  const staff=await getStaff(req,'payment')
  const cafe=await getCafe(db,staff.cafeId)
  const today=(await one<{day:string}>(db,"select to_char(timezone($1,now())::date,'YYYY-MM-DD') as day",[cafe.timezone]))!.day
  const existing=await db.query(`select c.*,m.name staff_name from cash_closes c join cafe_memberships m on(c.cafe_id,c.staff_id)=(m.cafe_id,m.id)
    where c.cafe_id=$1 order by service_date desc limit 60`,[staff.cafeId])
  res.json(json({ today, totals:await dailyCash(db,staff.cafeId,cafe.timezone,today), records:existing.rows }))
})

register.post('/cash-register/close',async (req,res) => {
  const staff=await getStaff(req,'payment')
  const input=z.object({ serviceDate:z.iso.date(), openingFloat:money,cashPaidOut:money, countedCash:money,
    notes:z.string().trim().max(400).default('') }).parse(req.body)
  const cafe=await getCafe(db,staff.cafeId)
  const row=await mutate(staff.cafeId,async(tx,emit) => {
    const today=(await one<{day:string}>(tx,"select to_char(timezone($1,now())::date,'YYYY-MM-DD') as day",[cafe.timezone]))!.day
    if (input.serviceDate!==today) fail(409,'DATE_CHANGED','The service day changed. Refresh to load the current cash totals.')
    const totals=await dailyCash(tx,staff.cafeId,cafe.timezone,today)
    const close=await one<{id:string}>(tx,`insert into cash_closes(cafe_id,staff_id,service_date,opening_float,received_cash,refunded_cash,
      other_cash_income,cash_paid_out,counted_cash,notes) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict(cafe_id,service_date) do nothing returning *`,[staff.cafeId,staff.id,today,input.openingFloat,totals.received_cash,
      totals.refunded_cash,totals.other_cash_income,input.cashPaidOut,input.countedCash,input.notes])
    if (!close) fail(409,'REGISTER_CLOSED','A closing count has already been saved for this service day.')
    await audit(tx,staff,'cash.register.closed',close.id)
    await emit('cash.register.closed',close.id)
    return close
  })
  res.status(201).json(json(row))
})

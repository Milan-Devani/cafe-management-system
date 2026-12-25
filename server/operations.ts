import { z } from 'zod'
import { db, type QueryRunner } from './data.js'
import { audit, mutate } from './events.js'
import { fail, idempotencyKey, money, one, reference, uuid } from './http.js'
import { getBill, getCafe, listOrderSql, type Customer, type MenuItem, type Session, type Table } from './queries.js'
import type { Staff } from './auth.js'
import { canUseChannel, prepareFulfillment, type FulfillmentInput } from './fulfillment-data.js'

export const orderInput = z.object({
  idempotencyKey,
  items: z.array(z.object({
    itemId: uuid,
    quantity: z.number().int().min(1).max(30),
    variantId: z.string().min(1).max(100).optional(),
    addonIds: z.array(z.string().min(1).max(100)).max(12).default([]),
    notes: z.string().trim().max(300).optional(),
    rewardId: uuid.optional(),
  })).min(1).max(40),
  notes: z.string().trim().max(500).optional(),
  redeemPoints: z.number().int().min(0).max(100_000).default(0),
})
export const paymentInput = z.object({
  idempotencyKey,
  method: z.enum(['cash', 'upi', 'card', 'bank_transfer']),
  amount: money.optional(),
  reference: z.string().trim().max(160).optional(),
})
export const kitchenInput = z.object({
  status: z.enum(['new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'rejected', 'cancelled']).optional(),
  reason: z.string().trim().min(2).max(300).optional(),
  priority: z.boolean().optional(),
  estimateMinutes: z.number().int().min(1).max(240).optional(),
  itemId: uuid.optional(),
  completed: z.boolean().optional(),
})

type OrderInput = z.infer<typeof orderInput>
type PaymentInput = z.infer<typeof paymentInput>
type KitchenInput = z.infer<typeof kitchenInput>
interface Order {
  id: string
  table_session_id: string | null
  customer_id: string | null
  status: string
}

export async function lockSession(tx: QueryRunner, cafeId: string, sessionId: string) {
  const session = await one<Session>(tx, 'select * from table_sessions where cafe_id=$1 and id=$2 for no key update', [cafeId, sessionId])
  if (!session) fail(404, 'SESSION_NOT_FOUND', 'This dining session could not be found.')
  return session
}

export async function activeCheckout(tx: QueryRunner, cafeId: string, sessionId: string) {
  return one<{ id: string; provider: 'razorpay' | 'cashfree'; amount: number }>(tx, `select id,provider,amount from payment_intents
    where cafe_id=$1 and table_session_id=$2 and status in ('creating','open')`, [cafeId, sessionId])
}

async function notice(tx: QueryRunner, cafeId: string, title: string, message: string, type: string) {
  await tx.query('insert into notifications (cafe_id,title,message,type) values ($1,$2,$3,$4)', [cafeId, title, message, type])
}

export async function placeOrder(
  cafeId: string, tableId: string | null, sessionId: string, customerId: string | null, input: OrderInput, staff?: Staff,
  fulfillment?: FulfillmentInput,
) {
  return mutate(cafeId, async (tx, emit) => {
    const session = await lockSession(tx, cafeId, sessionId)
    if (session.table_id !== tableId) fail(403, 'WRONG_TABLE', 'This order belongs to another table.')
    const previous = await one<Order>(tx, `select id,table_session_id,customer_id,status from orders
      where cafe_id=$1 and idempotency_key=$2`, [cafeId, input.idempotencyKey])
    if (previous) {
      if (previous.customer_id !== customerId || previous.table_session_id !== sessionId) fail(409, 'ORDER_KEY_IN_USE', 'This order reference is already in use.')
      return one(tx, `${listOrderSql} and o.id=$2`, [cafeId, previous.id])
    }
    if (session.status !== 'active') fail(409, 'TABLE_NOT_SEATED', 'This dining session is closed.')
    if (await activeCheckout(tx, cafeId, session.id)) fail(409, 'CHECKOUT_ACTIVE', 'An online checkout is open for this bill.')
    const bill = await getBill(tx, cafeId, session.id)
    if (bill.status !== 'unpaid') fail(409, 'BILL_LOCKED', 'Payment has started for this session. Ask your server to open a new tab.')
    const cafe = await getCafe(tx, cafeId)
    if (session.channel !== 'dine_in' && bill.order_count) fail(409,'ORDER_ALREADY_PLACED','This pickup or delivery already has an order.')
    if ((session.channel === 'takeaway' || session.channel === 'delivery') && !canUseChannel(cafe.settings,session.channel)) {
      fail(409,'ORDER_CHANNEL_DISABLED','This ordering option is unavailable.')
    }
    const available = (await tx.query<MenuItem>(`select m.id,m.name,m.price,m.available,m.variants,m.addons,m.prep_minutes
      from menu_items m join menu_categories c on (c.cafe_id,c.id)=(m.cafe_id,m.category_id)
      where m.cafe_id=$1 and m.id=any($2::uuid[]) and m.available and c.active`, [cafeId, input.items.map((entry) => entry.itemId)])).rows
    const itemMap = new Map(available.map((entry) => [entry.id, entry]))
    const customer = customerId
      ? await one<Customer>(tx, 'select * from customers where cafe_id=$1 and id=$2 for update', [cafeId, customerId])
      : undefined
    if (customerId && !customer) fail(404, 'CUSTOMER_NOT_FOUND', 'This customer could not be found.')

    const lines = []
    const rewards = new Set<string>()
    const totalSpend = customer ? (await one<{ amount: number }>(tx, `select coalesce(sum(total),0)::int amount from orders
      where cafe_id=$1 and customer_id=$2 and status='completed'`, [cafeId, customer.id]))?.amount || 0 : 0
    for (const entry of input.items) {
      const item = itemMap.get(entry.itemId)
      if (!item) fail(409, 'ITEM_UNAVAILABLE', 'A menu item is no longer available. Review your cart and try again.')
      const variant = entry.variantId ? item.variants.find((option) => option.id === entry.variantId) : undefined
      if (entry.variantId && !variant) fail(400, 'INVALID_VARIANT', `Choose an available option for ${item.name}.`)
      const addOns = [...new Set(entry.addonIds)].map((id) => item.addons.find((option) => option.id === id))
      if (addOns.some((option) => !option)) fail(400, 'INVALID_ADDON', `Choose available add-ons for ${item.name}.`)
      let price = item.price + (variant?.price || 0) + addOns.reduce((sum, option) => sum + (option?.price || 0), 0)
      if (entry.rewardId) {
        if (!customer || entry.quantity !== 1 || entry.variantId || entry.addonIds.length || rewards.has(entry.rewardId)) {
          fail(400, 'INVALID_REWARD', 'Choose one standard item for each available reward.')
        }
        const reward = await one(tx, `select r.id from complimentary_rules r where r.cafe_id=$1 and r.id=$2
          and r.menu_item_id=$3 and r.enabled and (r.expires_at is null or r.expires_at>now())
          and r.min_visits<=$4 and r.min_spend<=$5 and not exists (
            select 1 from reward_redemptions d where d.cafe_id=$1 and d.rule_id=r.id and d.customer_id=$6)`, [
          cafeId, entry.rewardId, item.id, customer.visits, totalSpend, customer.id,
        ])
        if (!reward) fail(409, 'REWARD_UNAVAILABLE', 'This complimentary reward is no longer available.')
        rewards.add(entry.rewardId)
        price = 0
      }
      lines.push({
        itemId: item.id, name: item.name, quantity: entry.quantity, price, notes: entry.notes || '',
        prep: item.prep_minutes, customizations: { variant, addons: addOns, complimentary: Boolean(entry.rewardId) },
      })
    }
    const foodSubtotal = lines.reduce((sum, item) => sum + item.price * item.quantity, 0)
    const fee = await prepareFulfillment(tx,cafeId,session.id,session.channel,fulfillment,foodSubtotal)
    const subtotal = foodSubtotal + fee
    if (subtotal > 100_000_000) fail(400, 'ORDER_LIMIT', 'This order exceeds the maximum amount. Place smaller orders.')
    let discount = 0
    if (input.redeemPoints) {
      const rate = typeof cafe.settings.pointValue === 'number' ? cafe.settings.pointValue : 100
      if (cafe.settings.loyaltyEnabled === false || !customer || input.redeemPoints > customer.points || rate <= 0) {
        fail(409, 'POINTS_UNAVAILABLE', 'You do not have enough points for this redemption.')
      }
      discount = input.redeemPoints * rate
      if (discount > foodSubtotal) fail(400, 'REDEMPTION_LIMIT', 'Redeem fewer points for this order.')
    }
    const tax = Math.round((subtotal - discount) * cafe.tax_bps / 10_000)
    const total = subtotal - discount + tax
    const order = await one<Order>(tx, `insert into orders
      (cafe_id,table_id,table_session_id,customer_id,number,source,subtotal,tax,discount,total,notes,idempotency_key,estimate_minutes,fulfillment_fee)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id,table_session_id,customer_id,status`, [
      cafeId, session.table_id, session.id, customerId, reference('EO'), session.channel === 'dine_in' && staff ? 'pos' : session.channel, subtotal, tax,
      discount, total, input.notes || '', input.idempotencyKey, Math.max(...lines.map((line) => line.prep)), fee,
    ])
    if (!order) fail(500, 'ORDER_FAILED', 'We couldn’t place this order. Please try again.')
    for (const line of lines) {
      await tx.query(`insert into order_items (cafe_id,order_id,menu_item_id,name,quantity,unit_price,customizations,notes)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`, [
        cafeId, order.id, line.itemId, line.name, line.quantity, line.price, JSON.stringify(line.customizations), line.notes,
      ])
    }
    if (customer) {
      const visit = await one(tx, `insert into customer_visits (cafe_id,table_session_id,customer_id)
        values ($1,$2,$3) on conflict (cafe_id,table_session_id,customer_id) do nothing returning id`, [cafeId, session.id, customer.id])
      if (customer.visits && visit) {
        await notice(tx, cafeId, 'Returning customer', `${customer.name} has placed another order.`, 'customer.returned')
        await emit('customer.returned', customer.id)
      }
      if (input.redeemPoints) {
        await tx.query(`update customers set points=points-$3 where cafe_id=$1 and id=$2`, [cafeId, customer.id, input.redeemPoints])
        await tx.query(`insert into loyalty_transactions (cafe_id,customer_id,table_session_id,points,reason,idempotency_key)
          values ($1,$2,$3,$4,'redemption',$5)`, [cafeId, customer.id, session.id, -input.redeemPoints, `redeem:${order.id}`])
        await emit('loyalty.points.redeemed', customer.id, session.id)
      }
      for (const id of rewards) {
        await tx.query(`insert into reward_redemptions (cafe_id,rule_id,customer_id,order_id) values ($1,$2,$3,$4)`, [cafeId, id, customer.id, order.id])
        await emit('reward.redeemed', id, session.id)
      }
    }
    if (session.bill_requested_at) {
      await tx.query('update table_sessions set bill_requested_at=null,bill_alert_status=null where cafe_id=$1 and id=$2', [cafeId, session.id])
    }
    if (staff) await audit(tx, staff, 'order.created', order.id)
    await notice(tx, cafeId, 'New order', 'A new ticket is ready for the kitchen.', 'order.created')
    await emit('order.created', order.id, session.id)
    return one(tx, `${listOrderSql} and o.id=$2`, [cafeId, order.id])
  })
}

export const transitions: Record<string, readonly string[]> = {
  new: ['accepted', 'rejected', 'cancelled'],
  accepted: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['served'],
  served: [],
  completed: [],
  rejected: [],
  cancelled: [],
}

export async function updateOrder(staff: Staff, orderId: string, input: KitchenInput) {
  if (!input.status && !input.itemId && input.estimateMinutes === undefined && input.priority === undefined) {
    fail(400, 'NO_CHANGES', 'Choose an order change.')
  }
  return mutate(staff.cafeId, async (tx, emit) => {
    const order = await one<Order>(tx, 'select id,table_session_id,customer_id,status from orders where cafe_id=$1 and id=$2 for update', [staff.cafeId, orderId])
    if (!order) fail(404, 'ORDER_NOT_FOUND', 'This order could not be found.')
    const next = input.status !== order.status ? input.status : undefined
    if (next && !transitions[order.status]?.includes(next)) fail(409, 'STATUS_CONFLICT', 'This order has already moved to another step.')
    if (next === 'served' && await one(tx,"select id from table_sessions where cafe_id=$1 and id=$2 and channel<>'dine_in'",[staff.cafeId,order.table_session_id])) {
      fail(409,'FULFILLMENT_REQUIRED','Use the fulfillment view to complete pickup or delivery.')
    }
    if (next && ['rejected','cancelled'].includes(next) && order.table_session_id) {
      await tx.query("update fulfillments set status='cancelled',status_reason=$3,updated_at=now() where cafe_id=$1 and table_session_id=$2 and status='queued'",
        [staff.cafeId,order.table_session_id,input.reason || 'Order cancelled'])
    }
    if (next === 'rejected' && !input.reason) fail(400, 'REASON_REQUIRED', 'Enter a reason before rejecting this order.')
    if (input.itemId) {
      if (!['accepted', 'preparing', 'ready'].includes(order.status)) fail(409, 'ITEM_STATUS_CONFLICT', 'Start this ticket before updating individual items.')
      const item = await one(tx, 'update order_items set completed=$4 where cafe_id=$1 and order_id=$2 and id=$3 returning id', [
        staff.cafeId, order.id, input.itemId, input.completed ?? true,
      ])
      if (!item) fail(404, 'LINE_NOT_FOUND', 'This item does not appear on the order.')
    }
    if (next) {
      const cafe = await getCafe(tx, staff.cafeId)
      if (next === (cafe.settings.inventoryDeductionStage ?? 'preparing')) {
        await tx.query('select consume_order_inventory($1,$2)', [staff.cafeId, order.id])
        const low = await one<{ count: number }>(tx, `select count(*)::int count from inventory_items v
          join inventory_transactions tr on (tr.cafe_id,tr.inventory_item_id)=(v.cafe_id,v.id)
          where tr.cafe_id=$1 and tr.order_id=$2 and v.stock<=v.minimum_stock`, [staff.cafeId, order.id])
        if (low?.count) {
          await notice(tx, staff.cafeId, 'Low stock', 'Ingredients used on a kitchen ticket have reached their minimum stock.', 'inventory.low_stock')
          await emit('inventory.low_stock', order.id)
        }
      }
      if (next === 'ready') {
        await tx.query('update order_items set completed=true where cafe_id=$1 and order_id=$2', [staff.cafeId, order.id])
        await notice(tx, staff.cafeId, 'Food ready', 'A ticket is ready to serve.', 'order.ready')
      }
      if (['rejected', 'cancelled'].includes(next) && order.customer_id) {
        const entry = await one<{ points: number }>(tx, 'select points from loyalty_transactions where cafe_id=$1 and idempotency_key=$2', [
          staff.cafeId, `redeem:${order.id}`,
        ])
        if (entry?.points && entry.points < 0) {
          await tx.query('update customers set points=points-$3 where cafe_id=$1 and id=$2', [staff.cafeId, order.customer_id, entry.points])
          await tx.query(`insert into loyalty_transactions (cafe_id,customer_id,table_session_id,points,reason,idempotency_key)
            values ($1,$2,$3,$4,'reversal',$5)`, [staff.cafeId, order.customer_id, order.table_session_id, -entry.points, `reverse:${order.id}`])
        }
        await tx.query(`delete from reward_redemptions where cafe_id=$1 and order_id=$2 and not exists (
          select 1 from inventory_transactions where cafe_id=$1 and order_id=$2)`, [staff.cafeId, order.id])
      }
    }
    await tx.query(`update orders set status=coalesce($3,status),priority=coalesce($4,priority),
      estimate_minutes=coalesce($5,estimate_minutes),rejection_reason=coalesce($6,rejection_reason),updated_at=now()
      where cafe_id=$1 and id=$2`, [staff.cafeId, order.id, next || null, input.priority ?? null, input.estimateMinutes || null, input.reason || null])
    await audit(tx, staff, next ? `order.${next}` : 'order.updated', order.id)
    await emit(next ? `order.${next}` : 'order.updated', order.id, order.table_session_id)
    return one(tx, `${listOrderSql} and o.id=$2`, [staff.cafeId, order.id])
  })
}

type OnlinePayment = { id: string; provider: 'razorpay' | 'cashfree'; amount: number; paymentId: string; orderId?: string }
export async function recordPayment(staff: Staff | { cafeId: string; id?: undefined }, sessionId: string, input: PaymentInput, online?: OnlinePayment) {
  return mutate(staff.cafeId, async (tx, emit) => {
    const session = await lockSession(tx, staff.cafeId, sessionId)
    const previous = await one<{ table_session_id: string }>(tx, 'select * from payments where cafe_id=$1 and idempotency_key=$2', [
      staff.cafeId, input.idempotencyKey,
    ])
    if (previous) {
      if (previous.table_session_id !== session.id) fail(409, 'PAYMENT_KEY_IN_USE', 'This payment reference is already in use.')
      return { payment: previous, bill: await getBill(tx, staff.cafeId, session.id) }
    }
    if (session.status !== 'active') fail(409, 'SESSION_CLOSED', 'This session is closed.')
    const checkout = await activeCheckout(tx, staff.cafeId, sessionId)
    if (online && (!checkout || checkout.id !== online.id || checkout.amount !== online.amount || checkout.provider !== online.provider)) {
      fail(409, 'CHECKOUT_CHANGED', 'This online checkout no longer matches the bill.')
    }
    if (!online && checkout) fail(409, 'CHECKOUT_ACTIVE', 'Reconcile the open online checkout before collecting at the counter.')
    const bill = await getBill(tx, staff.cafeId, session.id)
    if (!bill.order_count || bill.status === 'paid') fail(409, 'NO_AMOUNT_DUE', 'There is no unpaid bill for this table.')
    const pending = await one(tx, `select id from orders where cafe_id=$1 and table_session_id=$2 and status in ('new','accepted','preparing','ready') limit 1`, [
      staff.cafeId, session.id,
    ])
    if (pending) fail(409, 'ORDER_NOT_SERVED', 'Mark all finished tickets as served before recording payment.')
    const amount = online?.amount ?? input.amount ?? bill.due
    const method = online?.provider ?? input.method
    if (amount > bill.due || (amount === 0 && bill.due > 0)) fail(400, 'INVALID_AMOUNT', 'Enter an amount within the balance due.')
    const cafe = await getCafe(tx, staff.cafeId)
    if (amount < bill.due && cafe.settings.partialPayments === false) fail(409, 'PARTIAL_DISABLED', 'This café requires the full remaining payment.')
    const fullyPaid = amount === bill.due
    const invoice = await one<{ id: string }>(tx, `insert into invoices (cafe_id,table_session_id,number,subtotal,tax,discount,total,status)
      values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (cafe_id,table_session_id) do update set status=excluded.status returning id`, [
      staff.cafeId, session.id, reference('INV'), bill.subtotal, bill.tax, bill.discount, bill.total, fullyPaid ? 'paid' : 'partial',
    ])
    const payment = await one(tx, `insert into payments (cafe_id,table_session_id,invoice_id,amount,method,status,reference,idempotency_key)
      values ($1,$2,$3,$4,$5,'completed',$6,$7) returning *`, [
      staff.cafeId, session.id, invoice!.id, amount, method, online?.paymentId || input.reference || null, input.idempotencyKey,
    ])
    if (fullyPaid) {
      const visits = (await tx.query<{ customer_id: string }>(`update customer_visits v set completed_at=now()
        where v.cafe_id=$1 and v.table_session_id=$2 and v.completed_at is null and exists (
          select 1 from orders o where o.cafe_id=v.cafe_id and o.table_session_id=v.table_session_id
            and o.customer_id=v.customer_id and o.status='served')
        returning customer_id`, [staff.cafeId, session.id])).rows.sort((a, b) => a.customer_id.localeCompare(b.customer_id))
      const pointsPerHundred = typeof cafe.settings.pointsPerHundred === 'number' ? cafe.settings.pointsPerHundred : 10
      for (const visit of visits) {
        const spend = await one<{ subtotal: number }>(tx, `select coalesce(sum(subtotal-discount-fulfillment_fee),0)::int subtotal from orders
          where cafe_id=$1 and table_session_id=$2 and customer_id=$3 and status='served'`, [staff.cafeId, session.id, visit.customer_id])
        const points = cafe.settings.loyaltyEnabled === false ? 0 : Math.floor((spend?.subtotal || 0) * pointsPerHundred / 10_000)
        await tx.query('update customers set visits=visits+1,last_visit_at=now(),points=points+$3 where cafe_id=$1 and id=$2', [
          staff.cafeId, visit.customer_id, points,
        ])
        if (points > 0) {
          await tx.query(`insert into loyalty_transactions (cafe_id,customer_id,table_session_id,points,reason,idempotency_key)
            values ($1,$2,$3,$4,'earn',$5)`, [
            staff.cafeId, visit.customer_id, session.id, points, `earn:${session.id}:${visit.customer_id}`,
          ])
          await emit('loyalty.points.earned', visit.customer_id, session.id)
        }
      }
      await tx.query(`update orders set status='completed',updated_at=now() where cafe_id=$1 and table_session_id=$2 and status='served'`, [
        staff.cafeId, session.id,
      ])
      if (session.channel !== 'dine_in') await tx.query("update table_sessions set status='closed',closed_at=now() where cafe_id=$1 and id=$2",[staff.cafeId,session.id])
    }
    if (online) await tx.query("update payment_intents set status='paid',provider_order_id=$3 where cafe_id=$1 and id=$2", [staff.cafeId, online.id, online.orderId ?? null])
    if (staff.id) await audit(tx, { cafeId: staff.cafeId, id: staff.id }, 'payment.recorded', invoice!.id, { amount, method })
    await notice(tx, staff.cafeId, 'Payment received', fullyPaid ? 'The table bill is paid.' : 'A partial table payment was recorded.', 'payment.completed')
    await emit('payment.completed', invoice!.id, session.id)
    return { payment, bill: await getBill(tx, staff.cafeId, session.id) }
  })
}

export async function setTableState(staff: Staff, tableId: string, action: 'seat' | 'close' | 'clean', guests?: number) {
  return mutate(staff.cafeId, async (tx, emit) => {
    const table = await one<Table>(tx, 'select * from cafe_tables where cafe_id=$1 and id=$2 and archived_at is null for no key update', [staff.cafeId, tableId])
    if (!table) fail(404, 'TABLE_NOT_FOUND', 'This table could not be found.')
    let session: Session | undefined
    let status = table.status
    if (action === 'seat') {
      if (!['available', 'reserved'].includes(status)) fail(409, 'TABLE_OCCUPIED', 'This table is not available to seat.')
      if ((guests || 1) > table.seats) fail(400, 'TOO_MANY_GUESTS', 'This party exceeds the table capacity.')
      session = await one<Session>(tx, 'insert into table_sessions (cafe_id,table_id,guests) values($1,$2,$3) returning *', [
        staff.cafeId, table.id, guests || 1,
      ])
      status = 'occupied'
    }
    if (action === 'close') {
      session = await one<Session>(tx, 'select * from table_sessions where cafe_id=$1 and table_id=$2 and status=$3 for no key update', [
        staff.cafeId, table.id, 'active',
      ])
      if (!session) fail(409, 'NO_ACTIVE_SESSION', 'This table has no open dining session.')
      const bill = await getBill(tx, staff.cafeId, session.id)
      if (bill.order_count && bill.status !== 'paid') fail(409, 'UNPAID_BILL', 'Complete payment before closing this table.')
      session = await one<Session>(tx, `update table_sessions set status='closed',closed_at=now() where cafe_id=$1 and id=$2 returning *`, [
        staff.cafeId, session.id,
      ])
      await tx.query(`update service_requests set status='cancelled',completed_at=now()
        where cafe_id=$1 and table_session_id=$2 and status not in ('completed','cancelled','declined')`, [staff.cafeId, session!.id])
      status = 'cleaning'
    }
    if (action === 'clean') {
      if (status !== 'cleaning') fail(409, 'TABLE_NOT_CLEANING', 'Close the dining session before marking this table clean.')
      status = 'available'
    }
    const updated = await one(tx, 'update cafe_tables set status=$3 where cafe_id=$1 and id=$2 returning *', [staff.cafeId, table.id, status])
    await audit(tx, staff, `table.${action}`, table.id)
    await emit(action === 'seat' ? 'table.session.started' : action === 'close' ? 'table.session.closed' : 'table.status.updated', table.id, session?.id)
    return { table: updated, session }
  })
}

import { Router } from 'express'
import { z } from 'zod'
import { getStaff } from './auth.js'
import { db } from './data.js'
import { audit, mutate } from './events.js'
import { fail, idempotencyKey, json, limit, money, offset, one, reference, uuid } from './http.js'
import { getCafe } from './queries.js'

export const procurement = Router()
const label = z.string().trim().min(1).max(120)
const notes = z.string().trim().max(500).default('')
const quantity = z.number().positive().max(1_000_000).multipleOf(.001)
const page = z.object({ limit, offset, search: z.string().trim().max(120).default('') })
const supplier = z.object({ name: label, email: z.union([z.email(),z.literal('')]).default(''),
  phone: z.string().trim().max(32).default(''), notes, active: z.boolean().default(true) })

procurement.get('/suppliers',async (req,res) => {
  const staff = await getStaff(req,'inventoryRead')
  const input = page.parse(req.query)
  const rows = await db.query("select * from suppliers where cafe_id=$1 and name ilike '%'||$2||'%' order by name limit $3 offset $4",
    [staff.cafeId,input.search,input.limit,input.offset])
  res.json(json(rows.rows))
})
for (const method of ['post','patch'] as const) procurement[method](method === 'post' ? '/suppliers' : '/suppliers/:id', async (req,res) => {
  const staff = await getStaff(req,'inventoryWrite')
  const input = supplier.parse(req.body)
  const data = [staff.cafeId,input.name,input.email || null,input.phone || null,input.notes,input.active]
  const result = await mutate(staff.cafeId,async (tx,emit) => {
    const row: { id:string } | undefined = method === 'post'
      ? await one<{id:string}>(tx,'insert into suppliers(cafe_id,name,email,phone,notes,active) values($1,$2,$3,$4,$5,$6) returning *',data)
      : await one<{id:string}>(tx,'update suppliers set name=$2,email=$3,phone=$4,notes=$5,active=$6 where cafe_id=$1 and id=$7 returning *',
        [...data,z.object({ id:uuid }).parse(req.params).id])
    if (!row) fail(404,'SUPPLIER_NOT_FOUND','This supplier was not found.')
    await audit(tx,staff,'supplier.saved',row.id)
    await emit('supplier.updated',row.id)
    return row
  })
  res.status(method === 'post' ? 201 : 200).json(json(result))
})

type Ingredient = { id: string; stock: string; unit: string; unit_cost: number }
type Purchase = { id: string; status: string; number: string }
type PurchaseLine = { id: string; inventory_item_id: string; quantity: string; received: string; unit_cost: number }
const units: Record<string,{family:string;factor:number}> = {
  g:{family:'weight',factor:1}, kg:{family:'weight',factor:1000},
  ml:{family:'volume',factor:1}, l:{family:'volume',factor:1000},
}
function baseQuantity(value: number, source: string | undefined, target: string) {
  if (!source || source.trim().toLowerCase() === target.trim().toLowerCase()) return value
  const normalized = (unit: string) => unit.trim().toLowerCase().replace(/^grams?$/, 'g').replace(/^kilograms?$/, 'kg')
    .replace(/^millilit(?:er|re)s?$/, 'ml').replace(/^lit(?:er|re)s?$/, 'l')
  const from = units[normalized(source)]
  const to = units[normalized(target)]
  if (!from || !to || from.family !== to.family) fail(422,'INVALID_UNIT','Choose a unit compatible with the ingredient.')
  const converted = value * from.factor / to.factor
  const rounded = Math.round(converted*1000)/1000
  if (rounded <= 0 || rounded > 1_000_000 || Math.abs(rounded-converted) > 0.0000001) fail(422,'INVALID_QUANTITY','The quantity cannot be stored in the ingredient’s unit.')
  return rounded
}

procurement.get('/purchase-orders',async (req,res) => {
  const staff = await getStaff(req,'inventoryRead')
  const input = page.parse(req.query)
  const rows = await db.query(`select p.*,s.name supplier_name,
    (select coalesce(round(sum(l.quantity*l.unit_cost)),0)::int from purchase_lines l where (l.cafe_id,l.purchase_id)=(p.cafe_id,p.id)) total
    from purchase_orders p join suppliers s on(p.cafe_id,p.supplier_id)=(s.cafe_id,s.id)
    where p.cafe_id=$1 and (p.number ilike '%'||$2||'%' or s.name ilike '%'||$2||'%')
    order by p.created_at desc limit $3 offset $4`,[staff.cafeId,input.search,input.limit,input.offset])
  res.json(json(rows.rows))
})

procurement.get('/purchase-orders/:id',async (req,res) => {
  const staff = await getStaff(req,'inventoryRead')
  const id = uuid.parse(req.params.id)
  const record = await one(db,'select * from purchase_orders where cafe_id=$1 and id=$2',[staff.cafeId,id])
  if (!record) fail(404,'PURCHASE_NOT_FOUND','This purchase order was not found.')
  const lines = await db.query(`select l.*,v.name ingredient_name,v.unit from purchase_lines l
    join inventory_items v on(l.cafe_id,l.inventory_item_id)=(v.cafe_id,v.id)
    where l.cafe_id=$1 and l.purchase_id=$2 order by v.name`,[staff.cafeId,id])
  res.json(json({ ...record,lines:lines.rows }))
})

const purchaseInput = z.object({
  supplierId: uuid, expectedDate: z.iso.date().optional(), notes,
  lines:z.array(z.object({ ingredientId: uuid, quantity, inputUnit:z.string().trim().max(25).optional(), unitCost:money })).min(1).max(40)
    .refine((rows) => new Set(rows.map((row) => row.ingredientId)).size === rows.length,'List each ingredient once.'),
})
procurement.post('/purchase-orders',async (req,res) => {
  const staff = await getStaff(req,'inventoryWrite')
  const input = purchaseInput.parse(req.body)
  const row = await mutate(staff.cafeId,async (tx,emit) => {
    if (!await one(tx,'select id from suppliers where cafe_id=$1 and id=$2 and active',[staff.cafeId,input.supplierId])) {
      fail(404,'SUPPLIER_NOT_FOUND','Choose an active supplier.')
    }
    const purchase = (await one<Purchase>(tx,`insert into purchase_orders(cafe_id,supplier_id,number,expected_date,notes)
      values($1,$2,$3,$4,$5) returning *`,[staff.cafeId,input.supplierId,reference('PO'),input.expectedDate ?? null,input.notes]))!
    let total = 0
    for (const line of input.lines) {
      const ingredient = await one<Ingredient>(tx,'select id,unit from inventory_items where cafe_id=$1 and id=$2',[staff.cafeId,line.ingredientId])
      if (!ingredient) fail(404,'INGREDIENT_NOT_FOUND','One of the ingredients was not found.')
      const amount = baseQuantity(line.quantity,line.inputUnit,ingredient.unit)
      total += amount * line.unitCost
      if (total > 100_000_000) fail(400,'PURCHASE_LIMIT','This purchase order exceeds the supported value.')
      await tx.query(`insert into purchase_lines(cafe_id,purchase_id,inventory_item_id,quantity,unit_cost)
        values($1,$2,$3,$4,$5)`,[staff.cafeId,purchase.id,ingredient.id,amount,line.unitCost])
    }
    await audit(tx,staff,'purchase.created',purchase.id)
    await emit('purchase.updated',purchase.id)
    return purchase
  })
  res.status(201).json(json(row))
})

procurement.patch('/purchase-orders/:id',async (req,res) => {
  const staff = await getStaff(req,'inventoryWrite')
  const id = uuid.parse(req.params.id)
  const { status } = z.object({ status:z.enum(['ordered','cancelled']) }).parse(req.body)
  const result = await mutate(staff.cafeId,async (tx,emit) => {
    const purchase = await one<Purchase>(tx,'select * from purchase_orders where cafe_id=$1 and id=$2 for update',[staff.cafeId,id])
    if (!purchase) fail(404,'PURCHASE_NOT_FOUND','This purchase order was not found.')
    if (purchase.status === status) return purchase
    if (!(purchase.status === 'draft' || (status === 'cancelled' && purchase.status === 'ordered'))) {
      fail(409,'PURCHASE_STATUS_CONFLICT','This purchase order cannot make that transition.')
    }
    const row = await one(tx,`update purchase_orders set status=$3,placed_at=case when $3='ordered' then now() else placed_at end
      where cafe_id=$1 and id=$2 returning *`,[staff.cafeId,id,status])
    await audit(tx,staff,`purchase.${status}`,id)
    await emit('purchase.updated',id)
    return row
  })
  res.json(json(result))
})

const receiptInput = z.object({ idempotencyKey, lines:z.array(z.object({ lineId:uuid,quantity,lot:label,expiresOn:z.iso.date().optional() }))
  .min(1).max(40).refine((rows) => new Set(rows.map((row) => row.lineId)).size === rows.length,'List each purchase line once.') })
procurement.post('/purchase-orders/:id/receive',async (req,res) => {
  const staff = await getStaff(req,'inventoryWrite')
  const id = uuid.parse(req.params.id)
  const input = receiptInput.parse(req.body)
  const result = await mutate(staff.cafeId,async (tx,emit) => {
    const purchase = await one<Purchase>(tx,'select * from purchase_orders where cafe_id=$1 and id=$2 for update',[staff.cafeId,id])
    if (!purchase) fail(404,'PURCHASE_NOT_FOUND','This purchase order was not found.')
    const prior = await one<{id:string;purchase_id:string}>(tx,'select id,purchase_id from inventory_receipts where cafe_id=$1 and idempotency_key=$2',[staff.cafeId,input.idempotencyKey])
    if (prior) {
      if (prior.purchase_id !== id) fail(409,'RECEIPT_KEY_IN_USE','This receipt reference is already in use.')
      return { id:prior.id,status:purchase.status }
    }
    if (!['ordered','partial'].includes(purchase.status)) fail(409,'PURCHASE_NOT_OPEN','Place the purchase order before receiving stock.')
    const receipt = (await one<{id:string}>(tx,'insert into inventory_receipts(cafe_id,purchase_id,idempotency_key) values($1,$2,$3) returning id',
      [staff.cafeId,id,input.idempotencyKey]))!
    const lines = await tx.query<PurchaseLine>('select * from purchase_lines where cafe_id=$1 and purchase_id=$2 order by inventory_item_id',[staff.cafeId,id])
    const received = new Map(input.lines.map((row) => [row.lineId,row]))
    if (input.lines.some((item) => !lines.rows.some((line) => line.id === item.lineId))) fail(404,'LINE_NOT_FOUND','A line is missing from this purchase order.')
    for (const line of lines.rows) {
      const row = received.get(line.id)
      if (!row) continue
      const values = [staff.cafeId,line.id,row.quantity]
      if (!await one(tx,'update purchase_lines set received=received+$3 where cafe_id=$1 and id=$2 and received+$3<=quantity returning id',values)) {
        fail(409,'EXCESS_RECEIPT','The delivery exceeds the quantity remaining on the purchase order.')
      }
      await tx.query(`update inventory_items set unit_cost=round((stock*unit_cost+$3::numeric*$4::numeric)/(stock+$3::numeric))::int,stock=stock+$3::numeric
        where cafe_id=$1 and id=$2`, [staff.cafeId,line.inventory_item_id,row.quantity,line.unit_cost])
      await tx.query(`insert into inventory_batches(cafe_id,inventory_item_id,receipt_id,lot,initial_quantity,remaining,expires_on)
        values($1,$2,$3,$4,$5,$5,$6)`,[staff.cafeId,line.inventory_item_id,receipt.id,row.lot,row.quantity,row.expiresOn ?? null])
      await tx.query(`insert into inventory_transactions(cafe_id,inventory_item_id,quantity,reason,unit_cost,memo)
        values($1,$2,$3,'purchase_received',$4,$5)`,[staff.cafeId,line.inventory_item_id,row.quantity,line.unit_cost,`${purchase.number} · ${row.lot}`])
    }
    const remaining = await one(tx,'select id from purchase_lines where cafe_id=$1 and purchase_id=$2 and received<quantity limit 1',[staff.cafeId,id])
    const status = remaining ? 'partial' : 'received'
    await tx.query("update purchase_orders set status=$3,received_at=case when $3='received' then now() else received_at end where cafe_id=$1 and id=$2",[staff.cafeId,id,status])
    await audit(tx,staff,'purchase.received',id,{ receiptId:receipt.id })
    await emit('inventory.received',id)
    return { id:receipt.id,status }
  })
  res.status(201).json(result)
})

procurement.get('/stock-movements',async (req,res) => {
  const staff = await getStaff(req,'inventoryRead')
  const input = page.parse(req.query)
  const rows = await db.query(`select t.*,v.name ingredient_name,v.unit from inventory_transactions t
    join inventory_items v on(t.cafe_id,t.inventory_item_id)=(v.cafe_id,v.id) where t.cafe_id=$1
    and (v.name ilike '%'||$2||'%' or t.reason ilike '%'||$2||'%') order by t.created_at desc limit $3 offset $4`,
  [staff.cafeId,input.search,input.limit,input.offset])
  res.json(json(rows.rows))
})

procurement.get('/stock-batches',async (req,res) => {
  const staff = await getStaff(req,'inventoryRead')
  const input = page.parse(req.query)
  const rows = await db.query(`select b.*,v.name ingredient_name,v.unit from inventory_batches b
    join inventory_items v on(b.cafe_id,b.inventory_item_id)=(v.cafe_id,v.id)
    where b.cafe_id=$1 and (v.name ilike '%'||$2||'%' or b.lot ilike '%'||$2||'%')
    order by b.remaining>0 desc,b.expires_on nulls last,b.created_at desc limit $3 offset $4`,[staff.cafeId,input.search,input.limit,input.offset])
  res.json(json(rows.rows))
})

const movementInput = z.object({ ingredientId:uuid,quantity,reason:z.enum(['adjustment_in','adjustment_out','expired','damaged','wastage','supplier_return']),
  batchId:uuid.optional(),memo:z.string().trim().min(2).max(250) })
procurement.post('/stock-movements',async (req,res) => {
  const staff = await getStaff(req,'inventoryWrite')
  const input = movementInput.parse(req.body)
  const delta = input.reason === 'adjustment_in' ? input.quantity : -input.quantity
  const row = await mutate(staff.cafeId,async (tx,emit) => {
    if (input.batchId) {
      if (delta>0 || !await one(tx,'select id from inventory_batches where cafe_id=$1 and inventory_item_id=$2 and id=$3',
        [staff.cafeId,input.ingredientId,input.batchId])) fail(422,'INVALID_BATCH','Choose a batch for the selected ingredient.')
      await tx.query("select set_config('cafe.inventory_batch',$1,true)",[input.batchId])
    }
    const item = await one<Ingredient>(tx,'update inventory_items set stock=stock+$3 where cafe_id=$1 and id=$2 and stock+$3>=0 returning *',
      [staff.cafeId,input.ingredientId,delta])
    if (!item) fail(409,'INSUFFICIENT_STOCK','The ingredient does not have sufficient stock.')
    const entry = (await one<{id:string}>(tx,`insert into inventory_transactions(cafe_id,inventory_item_id,quantity,reason,unit_cost,memo)
      values($1,$2,$3,$4,$5,$6) returning *`,[staff.cafeId,item.id,delta,input.reason,item.unit_cost,input.memo]))!
    await audit(tx,staff,'inventory.adjusted',item.id,{ quantity:delta,reason:input.reason })
    await emit('inventory.adjusted',item.id)
    return entry
  })
  res.status(201).json(json(row))
})

procurement.get('/inventory-forecast',async (req,res) => {
  const staff=await getStaff(req,'inventoryRead')
  const cafe=await getCafe(db,staff.cafeId)
  const rows=await db.query(`with calendar as (
    select (timezone($2,now())::date-n)::date as day from generate_series(1,28) n
  ), usage as (
    select inventory_item_id,timezone($2,created_at)::date day_date,sum(-quantity) used
    from inventory_transactions where cafe_id=$1 and reason='consumption' and quantity<0
      and timezone($2,created_at)::date between timezone($2,now())::date-28 and timezone($2,now())::date-1
    group by inventory_item_id,day_date
  ), stats as (
    select i.id,sum(coalesce(u.used,0)) consumed,count(u.day_date)::int usage_days,
      avg(coalesce(u.used,0)) weekend_avg from inventory_items i cross join calendar d
      left join usage u on u.inventory_item_id=i.id and u.day_date=d.day
      where i.cafe_id=$1 and extract(isodow from d.day) in (6,7) group by i.id
  ), totals as (
    select inventory_item_id,sum(used) consumed,count(*)::int sample_days from usage group by inventory_item_id
  )
  select i.id,i.name,i.unit,i.stock,i.minimum_stock,i.maximum_stock,coalesce(t.sample_days,0) sample_days,
    case when coalesce(t.sample_days,0)>=3 then round(t.consumed/28,3) end daily,
    case when coalesce(t.sample_days,0)>=3 then round(t.consumed/4,3) end weekly,
    case when coalesce(s.usage_days,0)>=2 then round(s.weekend_avg*2,3) end weekend,
    case when coalesce(t.sample_days,0)>=3 then greatest(0,round(t.consumed/4+i.minimum_stock-i.stock,3)) end recommended,
    (select min(b.expires_on) from inventory_batches b where (b.cafe_id,b.inventory_item_id)=(i.cafe_id,i.id) and b.remaining>0) next_expiry
  from inventory_items i left join totals t on t.inventory_item_id=i.id left join stats s on s.id=i.id
  where i.cafe_id=$1 order by i.stock<=i.minimum_stock desc,i.name`,[staff.cafeId,cafe.timezone])
  res.json(json(rows.rows))
})

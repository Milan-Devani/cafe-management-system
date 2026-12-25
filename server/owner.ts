import { Router, type Request } from 'express'
import QRCode from 'qrcode'
import { z } from 'zod'
import { allowed, getStaff, type Capability } from './auth.js'
import { frontendUrl } from './config.js'
import { db, type QueryRunner } from './data.js'
import { audit, mutate } from './events.js'
import { fail, json, limit, money, offset, one, token, uuid } from './http.js'
import { kitchenInput, orderInput, paymentInput, placeOrder, recordPayment, setTableState, updateOrder } from './operations.js'
import { getBill, getCafe, listOrderSql, listRequestsSql, listTableSql } from './queries.js'

export const owner = Router()
export const kitchen = Router()

const orderStatuses = ['new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'rejected', 'cancelled'] as const
const quantity = z.number().min(0).max(1_000_000).multipleOf(0.001)
const name = z.string().trim().min(1).max(120)
const detail = z.string().trim().max(1500)
const labelList = z.array(z.string().trim().min(1).max(80)).max(24)
const imageUrl = z.string().trim().max(1000).refine((value) => {
  if (/^\/(images|menu)\/[A-Za-z0-9/_-]+\.[A-Za-z0-9]+$/.test(value)) return true
  try { return new URL(value).protocol === 'https:' } catch { return false }
}, 'Use a secure image URL.').nullable()
const options = z.array(z.object({ id: z.string().min(1).max(100), name, price: money })).max(20)
  .refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'Each option must have a unique reference.')

const categories = z.object({ name, sortOrder: z.number().int().min(0).max(10_000).default(0), active: z.boolean().default(true) })
const menu = z.object({
  categoryId: uuid, name, description: detail.default(''), price: money, imageUrl: imageUrl.default(null),
  dietary: labelList.default([]), allergens: labelList.default([]), prepMinutes: z.number().int().min(1).max(240).default(12),
  featured: z.boolean().default(false), available: z.boolean().default(true), variants: options.default([]), addons: options.default([]),
})
const tables = z.object({
  number: z.string().trim().min(1).max(24), name, zone: z.string().trim().max(60).default('Main floor'),
  seats: z.number().int().min(1).max(100).default(2),
})
const inventory = z.object({ name, unit: z.string().trim().min(1).max(40), stock: quantity.default(0),
  minimumStock: quantity.default(0), unitCost: money.default(0) })
const expense = z.object({ category: name, description: detail.default(''), amount: money.positive(), spentAt: z.iso.date().optional() })
const income = z.object({ category: name, description: detail, amount: money.positive(),
  method:z.enum(['cash','upi','card','bank_transfer']),earnedAt:z.iso.date() })
const recipes = z.object({ menuItemId: uuid, inventoryItemId: uuid, quantity: quantity.positive() })
const requestType = z.object({ name, icon: z.string().trim().max(40).default('bell'), sortOrder: z.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true) })
const rewards = z.object({ name, menuItemId: uuid, minVisits: z.number().int().min(0).max(10_000).default(1),
  minSpend: money.default(0), enabled: z.boolean().default(true), expiresAt: z.iso.datetime({ offset: true }).nullable().default(null) })
const campaigns = z.object({
  name, templateName: z.string().trim().min(1).max(100).regex(/^[a-z0-9_]+$/),
  baileysMessage: z.string().trim().max(1000).nullable().optional(),
  templateLanguage: z.string().regex(/^[a-z]{2}(?:_[A-Z]{2})?$/).default('en'),
  inactivityDays: z.number().int().min(1).max(730).default(30), status: z.enum(['draft', 'active', 'paused']).default('draft'),
  settings: z.object({ minVisits: z.number().int().min(1).max(500).optional(), cooldownDays: z.number().int().min(1).max(365).optional() }).default({}),
})
const queue = z.object({ name, phone: z.string().trim().max(30).optional(), guests: z.number().int().min(1).max(100).default(2),
  status: z.enum(['waiting', 'notified', 'seated', 'cancelled', 'no_show']).default('waiting'), notes: detail.default('') })
const reservations = queue.omit({ status: true }).extend({
  tableId: uuid.nullable().default(null),
  startsAt: z.iso.datetime({ offset: true }),
  status: z.enum(['pending', 'confirmed', 'seated', 'cancelled', 'no_show']).default('pending'),
})

type Collection = {
  table: string
  schema: z.ZodObject
  columns: Record<string, string>
  sort: string
  write: Capability
  read: Capability
  archive?: string
  search?: string[]
}
const collections: Record<string, Collection> = {
  categories: { table: 'menu_categories', schema: categories, columns: { name: 'name', sortOrder: 'sort_order', active: 'active' },
    sort: 'sort_order,name', read: 'menuRead', write: 'menuWrite', archive: 'active', search: ['name'] },
  menu: { table: 'menu_items', schema: menu, columns: { categoryId: 'category_id', name: 'name', description: 'description', price: 'price',
    imageUrl: 'image_url', dietary: 'dietary', allergens: 'allergens', prepMinutes: 'prep_minutes', featured: 'featured',
    available: 'available', variants: 'variants', addons: 'addons' }, sort: 'name', read: 'menuRead', write: 'menuWrite', archive: 'available',
    search: ['name', 'description'] },
  tables: { table: 'cafe_tables', schema: tables, columns: { number: 'number', name: 'name', zone: 'zone', seats: 'seats' },
    sort: 'number', read: 'floor', write: 'menuWrite', search: ['number', 'name', 'zone'] },
  inventory: { table: 'inventory_items', schema: inventory, columns: { name: 'name', unit: 'unit', stock: 'stock',
    minimumStock: 'minimum_stock', unitCost: 'unit_cost' }, sort: 'name', read: 'inventoryRead', write: 'inventoryWrite', search: ['name'] },
  expenses: { table: 'expenses', schema: expense, columns: { category: 'category', description: 'description', amount: 'amount', spentAt: 'spent_at' },
    sort: 'spent_at desc', read: 'finance', write: 'finance', search: ['category', 'description'] },
  income: { table: 'manual_income', schema: income, columns: { category:'category',description:'description',amount:'amount',
    method:'method',earnedAt:'earned_at' },sort:'earned_at desc,created_at desc',read:'finance',write:'finance',search:['category','description'] },
  recipes: { table: 'recipes', schema: recipes, columns: { menuItemId: 'menu_item_id', inventoryItemId: 'inventory_item_id', quantity: 'quantity' },
    sort: 'created_at desc', read: 'inventoryRead', write: 'inventoryWrite' },
  'request-types': { table: 'service_request_types', schema: requestType,
    columns: { name: 'name', icon: 'icon', sortOrder: 'sort_order', active: 'active' }, sort: 'sort_order,name',
    read: 'floor', write: 'menuWrite', archive: 'active', search: ['name'] },
  rewards: { table: 'complimentary_rules', schema: rewards, columns: { name: 'name', menuItemId: 'menu_item_id',
    minVisits: 'min_visits', minSpend: 'min_spend', enabled: 'enabled', expiresAt: 'expires_at' }, sort: 'name',
    read: 'customers', write: 'customers', archive: 'enabled', search: ['name'] },
  campaigns: { table: 'campaigns', schema: campaigns, columns: { name: 'name', templateName: 'template_name',
    baileysMessage: 'baileys_message',
    templateLanguage: 'template_language', inactivityDays: 'inactivity_days', status: 'status', settings: 'settings' },
    sort: 'created_at desc', read: 'marketing', write: 'marketing', search: ['name'] },
  waitlist: { table: 'waitlist', schema: queue, columns: { name: 'name', phone: 'phone', guests: 'guests', status: 'status', notes: 'notes' },
    sort: 'created_at', read: 'floor', write: 'floor', search: ['name'] },
  reservations: { table: 'reservations', schema: reservations,
    columns: { tableId: 'table_id', name: 'name', phone: 'phone', guests: 'guests', startsAt: 'starts_at', status: 'status', notes: 'notes' },
    sort: 'starts_at', read: 'floor', write: 'floor', search: ['name'] },
}

function sqlValues(collection: Collection, input: Record<string, unknown>) {
  return Object.entries(input).filter(([key, value]) => collection.columns[key] && value !== undefined).map(([key, value]) => {
    return [collection.columns[key], ['variants', 'addons', 'settings'].includes(key) ? JSON.stringify(value) : value] as const
  })
}

const page = z.object({ limit, offset, search: z.string().trim().max(120).default('') })
function identifier(req: Request) {
  return uuid.parse(req.params.id)
}

for (const [path, collection] of Object.entries(collections)) {
  owner.get(`/${path}`, async (req, res) => {
    const staff = await getStaff(req, collection.read)
    const input = page.parse(req.query)
    const search = collection.search?.length ? ` and (${collection.search.map((column) => `${column} ilike '%'||$4||'%'`).join(' or ')})` : ''
    const statement = path === 'tables'
      ? `${listTableSql}${search.replaceAll(/\b(number|name|zone)\b/g, 't.$1')} order by t.number limit $2 offset $3`
      : `select * from ${collection.table} where cafe_id=$1${search} order by ${collection.sort} limit $2 offset $3`
    const result = await db.query(statement, [staff.cafeId, input.limit, input.offset, ...(search ? [input.search] : [])])
    res.json(json(result.rows))
  })

  owner.post(`/${path}`, async (req, res) => {
    const staff = await getStaff(req, collection.write)
    const input = collection.schema.parse(req.body)
    const entries = sqlValues(collection, input)
    const row = await mutate(staff.cafeId, async (tx, emit) => {
      const item = await one<{ id: string; stock?: string | number }>(tx, `insert into ${collection.table}
        (cafe_id,${entries.map(([column]) => column).join(',')}) values ($1,${entries.map((_, index) => `$${index + 2}`).join(',')}) returning *`, [
        staff.cafeId, ...entries.map(([, value]) => value),
      ])
      if (!item) fail(500, 'CREATE_FAILED', 'This entry could not be added.')
      if (path === 'tables') {
        const code = token()
        await tx.query('insert into table_qr_codes (cafe_id,table_id,token) values ($1,$2,$3)', [staff.cafeId, item.id, code])
        Object.assign(item, { qr_token: code })
      }
      if (path === 'inventory' && Number(item.stock)) await recordStockChange(tx, staff.cafeId, item.id, Number(item.stock), 'opening')
      await audit(tx, staff, `${path}.created`, item.id)
      await emit(`${path}.updated`, item.id)
      return item
    })
    res.status(201).json(json(row))
  })

  owner.patch(`/${path}/:id`, async (req, res) => {
    const staff = await getStaff(req, collection.write)
    const id = identifier(req)
    const input = collection.schema.partial().parse(req.body)
    // Partial Zod schemas can apply defaults to omitted fields. Only persist supplied fields.
    const entries = sqlValues(collection, Object.fromEntries(Object.entries(input).filter(([key]) => Object.hasOwn(req.body, key))))
    if (!entries.length) fail(400, 'NO_CHANGES', 'Choose a field to update.')
    const row = await mutate(staff.cafeId, async (tx, emit) => {
      const before = path === 'inventory'
        ? await one<{ stock: string | number }>(tx, 'select stock from inventory_items where cafe_id=$1 and id=$2 for update', [staff.cafeId, id])
        : undefined
      const item = await one<{ id: string; stock?: string | number }>(tx, `update ${collection.table} set ${entries.map(
        ([column], index) => `${column}=$${index + 3}`,
      ).join(',')} where cafe_id=$1 and id=$2 returning *`, [staff.cafeId, id, ...entries.map(([, value]) => value)])
      if (!item) fail(404, 'ENTRY_NOT_FOUND', 'This entry could not be found.')
      if (before) {
        const change = Math.round((Number(item.stock) - Number(before.stock)) * 1000) / 1000
        if (change) await recordStockChange(tx, staff.cafeId, item.id, change, 'adjustment')
      }
      await audit(tx, staff, `${path}.updated`, item.id, { fields: entries.map(([column]) => column) })
      await emit(`${path}.updated`, item.id)
      return item
    })
    res.json(json(row))
  })

  owner.delete(`/${path}/:id`, async (req, res) => {
    const staff = await getStaff(req, collection.write)
    const id = identifier(req)
    await mutate(staff.cafeId, async (tx, emit) => {
      const draftOnly = path === 'campaigns' ? " and status='draft'" : ''
      const statement = path === 'tables'
        ? "update cafe_tables set archived_at=now(),status='archived' where cafe_id=$1 and id=$2 and status='available' returning id"
        : collection.archive
        ? `update ${collection.table} set ${collection.archive}=false where cafe_id=$1 and id=$2 returning id`
        : `delete from ${collection.table} where cafe_id=$1 and id=$2${draftOnly} returning id`
      if (!await one(tx, statement, [staff.cafeId, id])) fail(404, 'ENTRY_NOT_FOUND', 'This entry could not be removed.')
      await audit(tx, staff, `${path}.removed`, id)
      await emit(`${path}.updated`, id)
    })
    res.status(204).end()
  })
}

async function recordStockChange(tx: QueryRunner, cafeId: string, inventoryId: string, change: number, reason: 'opening' | 'adjustment') {
  await tx.query('insert into inventory_transactions (cafe_id,inventory_item_id,quantity,reason) values ($1,$2,$3,$4)', [
    cafeId, inventoryId, change, reason,
  ])
}

owner.post('/tables/:id/seat', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const { guests } = z.object({ guests: z.number().int().min(1).max(100).optional() }).parse(req.body ?? {})
  res.status(201).json(json(await setTableState(staff, identifier(req), 'seat', guests)))
})

for (const action of ['close', 'clean'] as const) {
  owner.post(`/tables/:id/${action}`, async (req, res) => {
    const staff = await getStaff(req, 'floor')
    res.json(json(await setTableState(staff, identifier(req), action)))
  })
}

owner.post('/tables/:id/rotate-qr', async (req, res) => {
  const staff = await getStaff(req, 'menuWrite')
  const id = identifier(req)
  const result = await mutate(staff.cafeId, async (tx, emit) => {
    if (!await one(tx, 'select id from cafe_tables where cafe_id=$1 and id=$2 for update', [staff.cafeId, id])) {
      fail(404, 'TABLE_NOT_FOUND', 'This table could not be found.')
    }
    await tx.query('update table_qr_codes set revoked_at=now() where cafe_id=$1 and table_id=$2 and revoked_at is null', [staff.cafeId, id])
    const qrToken = token()
    await tx.query('insert into table_qr_codes(cafe_id,table_id,token) values ($1,$2,$3)', [staff.cafeId, id, qrToken])
    await audit(tx, staff, 'table.qr.rotated', id)
    await emit('table.status.updated', id)
    return { qrToken }
  })
  res.json(result)
})

owner.get('/tables/:id/qr', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const code = await one<{ token: string }>(db, 'select token from table_qr_codes where cafe_id=$1 and table_id=$2 and revoked_at is null', [
    staff.cafeId, identifier(req),
  ])
  if (!code) fail(404, 'QR_NOT_FOUND', 'This table does not have a QR code.')
  const url = new URL(`/menu/${encodeURIComponent(code.token)}`, frontendUrl)
  res.type('image/png').send(await QRCode.toBuffer(url.href, { width: 600, margin: 3, errorCorrectionLevel: 'M' }))
})

owner.get('/orders', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const input = page.extend({ status: z.enum(orderStatuses).optional() }).parse(req.query)
  const result = await db.query(`${listOrderSql} and ($2::text is null or o.status=$2)
    and (o.number ilike '%'||$3||'%' or coalesce(t.name,'') ilike '%'||$3||'%') order by o.created_at desc limit $4 offset $5`, [
    staff.cafeId, input.status || null, input.search, input.limit, input.offset,
  ])
  res.json(json(result.rows))
})

owner.post('/orders', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const input = orderInput.extend({ tableId: uuid, sessionId: uuid, customerId: uuid.nullable().default(null) }).parse(req.body)
  res.status(201).json(json(await placeOrder(staff.cafeId, input.tableId, input.sessionId, input.customerId, input, staff)))
})

owner.patch('/orders/:id', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const input = kitchenInput.parse(req.body)
  if (input.status && !['served', 'cancelled'].includes(input.status) && !allowed(staff.role, 'kitchen')) {
    fail(403, 'FORBIDDEN', 'Kitchen staff manage preparation status.')
  }
  res.json(json(await updateOrder(staff, identifier(req), input)))
})

owner.get('/sessions/:id/bill', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const id = identifier(req)
  if (!await one(db, 'select id from table_sessions where cafe_id=$1 and id=$2', [staff.cafeId, id])) {
    fail(404, 'SESSION_NOT_FOUND', 'This dining session could not be found.')
  }
  res.json(json(await getBill(db, staff.cafeId, id)))
})

owner.post('/sessions/:id/payment', async (req, res) => {
  const staff = await getStaff(req, 'payment')
  res.status(201).json(json(await recordPayment(staff, identifier(req), paymentInput.parse(req.body))))
})

owner.get('/requests', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const input = page.parse(req.query)
  const requests = await db.query(`${listRequestsSql} and (r.type ilike '%'||$2||'%' or t.name ilike '%'||$2||'%')
    order by r.created_at desc limit $3 offset $4`, [staff.cafeId, input.search, input.limit, input.offset])
  res.json(json(requests.rows))
})

owner.patch('/requests/:id', async (req, res) => {
  const staff = await getStaff(req, 'floor')
  const id = identifier(req)
  const { status } = z.object({ status: z.enum(['pending', 'requested', 'acknowledged', 'in_progress', 'completed', 'cancelled', 'declined']) }).parse(req.body)
  const request = await mutate(staff.cafeId, async (tx, emit) => {
    const row = await one<{ status: string; table_session_id: string }>(tx,
      'select * from service_requests where cafe_id=$1 and id=$2 for update', [staff.cafeId, id])
    if (!row) fail(404, 'REQUEST_NOT_FOUND', 'This request could not be found.')
    if (row.status === status) return row
    if (['completed', 'cancelled', 'declined'].includes(row.status) || ['pending', 'requested'].includes(status)) fail(409, 'STATUS_CONFLICT', 'This request already moved to another step.')
    const changed = await one(tx, `update service_requests set status=$3,
      completed_at=case when $3 in ('completed','cancelled','declined') then now() else null end where cafe_id=$1 and id=$2 returning *`, [staff.cafeId, id, status])
    await audit(tx, staff, `service.request.${status}`, id)
    await emit(`service.request.${status}`, id, row.table_session_id)
    return changed
  })
  res.json(json(request))
})

kitchen.get('/orders', async (req, res) => {
  const staff = await getStaff(req, 'kitchen')
  const input = page.extend({ status: z.enum(orderStatuses).optional() }).parse(req.query)
  const result = await db.query(`${listOrderSql} and ($2::text is null or o.status=$2)
    and (o.number ilike '%'||$3||'%' or coalesce(t.name,'') ilike '%'||$3||'%')
    and (o.status in ('new','accepted','preparing','ready') or o.created_at>now()-interval '1 day')
    order by o.priority desc,o.created_at desc limit $4 offset $5`, [staff.cafeId, input.status || null, input.search, input.limit, input.offset])
  res.json(json(result.rows.map(({ customer_id, customer_name, ...order }) => order)))
})

kitchen.patch('/orders/:id', async (req, res) => {
  const staff = await getStaff(req, 'kitchen')
  const input = kitchenInput.parse(req.body)
  if (input.status === 'served' && !allowed(staff.role, 'floor')) fail(403, 'FORBIDDEN', 'Service staff mark tickets as served.')
  const order = await updateOrder(staff, identifier(req), input)
  const { customer_id, customer_name, ...safe } = order || {}
  res.json(json(safe))
})

for (const [action, status] of Object.entries({ accept: 'accepted', prepare: 'preparing', ready: 'ready' } as const)) {
  kitchen.post(`/orders/:id/${action}`, async (req, res) => {
    const staff = await getStaff(req, 'kitchen')
    const order = await updateOrder(staff, identifier(req), { status })
    const { customer_id, customer_name, ...safe } = order || {}
    res.json(json(safe))
  })
}

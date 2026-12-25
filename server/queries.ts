import { db, type QueryRunner } from './data.js'
import { fail, one } from './http.js'

export interface Cafe {
  id: string
  slug: string
  name: string
  description: string
  currency: string
  timezone: string
  logo_url: string | null
  tax_bps: number
  settings: Record<string, unknown>
}

export interface Table {
  id: string
  cafe_id: string
  number: string
  name: string
  zone: string
  seats: number
  status: string
}

export interface Session {
  id: string
  cafe_id: string
  table_id: string | null
  channel: 'dine_in' | 'takeaway' | 'delivery' | 'zomato' | 'swiggy'
  status: string
  opened_at: Date
  closed_at: Date | null
  bill_requested_at: Date | null
  guests: number
}

export interface Customer {
  id: string
  cafe_id: string
  name: string
  phone: string
  email: string | null
  marketing_consent: boolean
  points: number
  visits: number
  last_visit_at: Date | null
  created_at: Date
}

export interface Option {
  id: string
  name: string
  price: number
}

export interface MenuItem {
  id: string
  name: string
  price: number
  available: boolean
  variants: Option[]
  addons: Option[]
  prep_minutes: number
}

export const cafeFields = 'c.id,c.slug,c.name,c.description,c.currency,c.timezone,c.logo_url,c.tax_bps,coalesce(s.settings,\'{}\'::jsonb) settings'
const cafeSelect = `select ${cafeFields} from cafes c left join cafe_settings s on s.cafe_id=c.id`

export async function getCafe(runner: QueryRunner, id: string) {
  const cafe = await one<Cafe>(runner, `${cafeSelect} where c.id=$1`, [id])
  if (!cafe) fail(404, 'CAFE_NOT_FOUND', 'This café is unavailable.')
  return cafe
}

export async function getPublicCafe(slug?: string) {
  const cafe = await one<Cafe>(db, `${cafeSelect} where ($1::text is null or c.slug=$1) order by c.created_at limit 1`, [slug || null])
  if (!cafe) fail(404, 'CAFE_NOT_FOUND', 'This café is unavailable.')
  return cafe
}

export function publicCafe(cafe: Cafe) {
  const { settings, ...brand } = cafe
  const { primaryColor, welcomeMessage, emailRequired, phoneNumber, address, loyaltyEnabled, pointsPerHundred, pointValue, heroImage, takeawayEnabled, deliveryEnabled } = settings
  return { ...brand, settings: { primaryColor, welcomeMessage, emailRequired, phoneNumber, address, loyaltyEnabled, pointsPerHundred, pointValue, heroImage, takeawayEnabled, deliveryEnabled } }
}

export async function getQr(runner: QueryRunner, qr: string) {
  const table = await one<Table>(runner, `select t.id,t.cafe_id,t.number,t.name,t.zone,t.seats,t.status
    from table_qr_codes q join cafe_tables t on (t.cafe_id,t.id)=(q.cafe_id,q.table_id)
    where q.token=$1 and q.revoked_at is null and t.archived_at is null`, [qr])
  if (!table) fail(404, 'INVALID_QR', 'This table QR code is invalid. Ask your server for a current code.')
  return table
}

export function activeSession(runner: QueryRunner, cafeId: string, tableId: string, lock = false) {
  return one<Session>(runner, `select * from table_sessions
    where cafe_id=$1 and table_id=$2 and status='active' ${lock ? 'for no key update' : ''}`, [cafeId, tableId])
}

export const listTableSql = `select t.id,t.number,t.name,t.zone,t.seats,t.status,t.created_at,
  qr.token qr_token,s.id session_id,s.opened_at,s.guests,s.bill_requested_at
  from cafe_tables t left join table_qr_codes qr on qr.cafe_id=t.cafe_id and qr.table_id=t.id and qr.revoked_at is null
  left join table_sessions s on s.cafe_id=t.cafe_id and s.table_id=t.id and s.status='active'
  where t.cafe_id=$1 and t.archived_at is null`

export const listOrderSql = `select o.id,o.number,o.source,o.status,o.subtotal,o.tax,o.discount,o.total,o.notes,o.created_at,o.updated_at,
  o.table_id,o.table_session_id,o.customer_id,o.rejection_reason,o.priority,o.estimate_minutes,
  t.name table_name,t.number table_number,c.name customer_name,
  coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'menu_item_id',i.menu_item_id,'name',i.name,
    'quantity',i.quantity,'unit_price',i.unit_price,'customizations',i.customizations,'notes',i.notes,'completed',i.completed,
    'image_url',(select m.image_url from menu_items m where m.cafe_id=i.cafe_id and m.id=i.menu_item_id))
    order by i.created_at,i.id) from order_items i where i.cafe_id=o.cafe_id and i.order_id=o.id),'[]'::jsonb) items
  from orders o left join cafe_tables t on (t.cafe_id,t.id)=(o.cafe_id,o.table_id)
  left join customers c on (c.cafe_id,c.id)=(o.cafe_id,o.customer_id)
  where o.cafe_id=$1`

export const listRequestsSql = `select r.id,r.type,r.type_id,r.status,r.notes,r.created_at,r.completed_at,r.table_id,r.table_session_id,
  t.name table_name,t.number table_number
  from service_requests r join cafe_tables t on (t.cafe_id,t.id)=(r.cafe_id,r.table_id)
  where r.cafe_id=$1`

export interface Bill {
  subtotal: number
  tax: number
  discount: number
  total: number
  paid: number
  due: number
  order_count: number
  status: 'unpaid' | 'partial' | 'paid'
}

export async function getBill(runner: QueryRunner, cafeId: string, sessionId: string): Promise<Bill> {
  const totals = await one<Omit<Bill, 'due' | 'status'>>(runner, `select
    coalesce(sum(subtotal),0)::int subtotal,coalesce(sum(tax),0)::int tax,coalesce(sum(discount),0)::int discount,
    coalesce(sum(total),0)::int total,count(*)::int order_count,
    (select coalesce(sum(amount),0)::int from payments where cafe_id=$1 and table_session_id=$2 and status='completed') paid
    from orders where cafe_id=$1 and table_session_id=$2 and status not in ('cancelled','rejected')`, [cafeId, sessionId])
  const bill = totals ?? { subtotal: 0, tax: 0, discount: 0, total: 0, order_count: 0, paid: 0 }
  const invoice = await one<{ status: string }>(runner, 'select status from invoices where cafe_id=$1 and table_session_id=$2', [cafeId, sessionId])
  const due = Math.max(0, bill.total - bill.paid)
  return { ...bill, due, status: invoice?.status === 'paid' ? 'paid' : bill.paid > 0 ? 'partial' : 'unpaid' }
}

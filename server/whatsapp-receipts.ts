import { db } from './data.js'
import { one } from './http.js'
import { connectedWhatsappCafes, sendWhatsapp, whatsappConnected } from './whatsapp-link.js'

type Receipt = { id: string; cafe_id: string; invoice_id: string; customer_id: string }

export async function processWhatsappReceipts(since: string) {
  await db.query(`insert into whatsapp_receipts(cafe_id,invoice_id,customer_id)
    select distinct e.cafe_id,i.id,v.customer_id from outbox_events e
    join invoices i on (i.cafe_id,i.id)=(e.cafe_id,e.entity_id)
    join customer_visits v on (v.cafe_id,v.table_session_id)=(i.cafe_id,i.table_session_id)
    where e.topic='payment.completed' and e.created_at >= $1::timestamptz
      and i.status='paid' and v.completed_at is not null
      and not exists (select 1 from whatsapp_receipts r where r.cafe_id=i.cafe_id
        and r.invoice_id=i.id and r.customer_id=v.customer_id)
    limit 250
    on conflict (cafe_id,invoice_id,customer_id) do nothing`, [since])
  await db.query(`update whatsapp_receipts set status='failed',last_error='Delivery outcome unknown',updated_at=now()
    where status='sending' and updated_at < now()-interval '10 minutes'`)
  const connected = connectedWhatsappCafes()
  if (!connected.length) return
  const candidates = await db.query<Receipt>("select id,cafe_id,invoice_id,customer_id from whatsapp_receipts where status='pending' and cafe_id=any($1::uuid[]) order by created_at limit 50", [connected])
  for (const candidate of candidates.rows) {
    if (!whatsappConnected(candidate.cafe_id)) continue
    const receipt = await one<Receipt>(db, `update whatsapp_receipts set status='sending',updated_at=now()
      where id=$1 and status='pending' returning id,cafe_id,invoice_id,customer_id`, [candidate.id])
    if (!receipt) continue
    try {
      const detail = await one<{ phone: string; name: string; points: number; cafe: string; currency: string; number: string; total: number; table_session_id: string }>(db,
        `select g.phone,g.name,g.points,c.name cafe,c.currency,i.number,i.total,i.table_session_id
         from invoices i join cafes c on c.id=i.cafe_id
         join customers g on g.cafe_id=i.cafe_id and g.id=$3
         where i.cafe_id=$1 and i.id=$2 and i.status='paid'`, [receipt.cafe_id, receipt.invoice_id, receipt.customer_id])
      if (!detail) throw new Error('Receipt unavailable')
      const items = await db.query<{ name: string; quantity: number }>(`select oi.name,oi.quantity from order_items oi
        join orders o on (o.cafe_id,o.id)=(oi.cafe_id,oi.order_id)
        where o.cafe_id=$1 and o.table_session_id=$2 and o.status='completed' order by oi.created_at limit 100`, [receipt.cafe_id, detail.table_session_id])
      const total = new Intl.NumberFormat('en-IN', { style: 'currency', currency: detail.currency }).format(detail.total / 100)
      const lines = items.rows.map((item) => `${item.quantity} × ${item.name}`).join('\n')
      const message = `Thank you for visiting ${detail.cafe}.\nReceipt: ${detail.number}\n${lines ? `${lines}\n` : ''}Total paid: ${total}\nYour reward points: ${detail.points}`
      const reference = await sendWhatsapp(receipt.cafe_id, detail.phone, message)
      await db.query("update whatsapp_receipts set status='sent',provider_ref=$2,last_error=null,updated_at=now() where id=$1 and status='sending'", [receipt.id, reference])
    } catch {
      await db.query("update whatsapp_receipts set status='failed',last_error='Delivery outcome unknown',updated_at=now() where id=$1 and status='sending'", [receipt.id])
    }
  }
}

export function startWhatsappReceipts() {
  if (process.env.WHATSAPP_RECEIPTS_ENABLED !== 'true') return () => {}
  const since = process.env.WHATSAPP_RECEIPTS_SINCE
  if (!since || Number.isNaN(Date.parse(since))) throw new Error('WHATSAPP_RECEIPTS_SINCE must be an ISO date when receipts are enabled.')
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try { await processWhatsappReceipts(since) }
    catch { console.error('WhatsApp receipt processing failed.') }
    finally { running = false }
  }
  void run()
  const timer = setInterval(() => void run(), 30_000)
  timer.unref()
  return () => clearInterval(timer)
}

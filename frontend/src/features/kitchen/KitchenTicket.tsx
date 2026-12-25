import { useState, useEffect } from 'react'
import { Clock3, Printer, Flame, TriangleAlert, MoreHorizontal, Utensils } from 'lucide-react'
import { type OrderItem, type Order, orderNumber } from '../../shared/models'
import { lanes, type Change, type Overlay } from './model'
import { statusText, ActionMenu, Button, Status } from '../../shared/ui'

function itemCustomizations(item: OrderItem) {
  if (!item.customizations || typeof item.customizations !== 'object') return ''
  const info = item.customizations as { variant?: { name?: string }; addons?: { name?: string }[]; complimentary?: boolean }
  return [info.variant?.name, ...((info.addons || []).map(addon => addon.name)), info.complimentary && 'Complimentary'].filter(Boolean).join(', ')
}

function TicketAge({ order }: { order: Order }) {
  const [now, setNow] = useState(Date.now)
  const terminal = ['served', 'completed', 'cancelled', 'rejected'].includes(order.status)
  useEffect(() => {
    if (terminal) return
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [terminal])
  const created = new Date(order.createdAt).getTime()
  const end = terminal && order.updatedAt ? new Date(order.updatedAt).getTime() : now
  const minutes = Math.max(0, Math.floor((end - created) / 60000))
  if (!Number.isFinite(minutes)) return null
  const overdue = !terminal && order.status !== 'ready' && order.estimateMinutes !== undefined && minutes > order.estimateMinutes
  return <span className="ticket-age" data-overdue={overdue}>
    <Clock3 size={14} aria-hidden="true" /> {minutes < 1 ? '<1 min' : `${minutes} min`}{overdue && ' · late'}
  </span>
}

export function TicketItem({ item, disabled, allowsChanges, onChange }: {
  item: OrderItem
  disabled: boolean
  allowsChanges: boolean
  onChange: () => void
}) {
  const customizations = itemCustomizations(item)
  const [photoFailed, setPhotoFailed] = useState(false)
  useEffect(() => setPhotoFailed(false), [item.imageUrl])
  return <li className="ticket-item">
    <div className="kitchen-item-row">
      {item.imageUrl && !photoFailed ? <img className="kitchen-item-image" src={item.imageUrl} alt="" loading="lazy" onError={() => setPhotoFailed(true)} /> : <span className="kitchen-item-image kitchen-item-placeholder" aria-hidden="true"><Utensils size={17} /></span>}
      <div className="kitchen-item-details"><div className="kitchen-item-label" data-completed={Boolean(item.completed)}>
        {allowsChanges && <input type="checkbox" checked={Boolean(item.completed)} onChange={onChange} disabled={disabled} aria-label={`Mark ${item.name} ${item.completed ? 'unfinished' : 'complete'}`} />}
        <span><strong>{item.quantity}×</strong> {item.name}</span>
      </div>
      {customizations && <small>{customizations}</small>}
      {item.notes && <small className="ticket-item-note">{item.notes}</small>}</div>
    </div>
  </li>
}

export function KitchenTicket({ order, lane, disabled, canServe, onChange, onOverlay }: {
  order: Order
  lane: typeof lanes[number]
  disabled: boolean
  canServe: boolean
  onChange: (change: Change) => void
  onOverlay: (type: NonNullable<Overlay>['type']) => void
}) {
  const isHistory = lane.value === 'history'
  const mayAdvance = !isHistory && (lane.value !== 'ready' || (canServe && Boolean(order.tableName)))
  const mayEditItems = ['accepted', 'preparing', 'ready'].includes(order.status)
  const table = order.tableName || (order.tableNumber ? `Table ${order.tableNumber}` : statusText(order.source))
  const menu = [{ label: 'Print ticket', icon: <Printer size={15} />, action: () => onOverlay('print') }]
  if (!isHistory) {
    menu.push(
      { label: order.priority ? 'Remove priority' : 'Prioritize ticket', icon: <Flame size={15} />, action: () => onChange({ priority: !order.priority }) },
      { label: 'Set prep time', icon: <Clock3 size={15} />, action: () => onOverlay('estimate') },
    )
  }
  if (lane.value === 'new') menu.push({ label: 'Reject order', icon: <TriangleAlert size={15} />, action: () => onOverlay('reject') })

  return <article className="ticket" data-priority={Boolean(order.priority)}>
    <div className="ticket-header">
      <div><strong>{orderNumber(order.number)}</strong><small>{table}</small></div>
      <ActionMenu trigger={<Button size="icon" variant="ghost" disabled={disabled} aria-label={`Actions for order ${orderNumber(order.number)}`}><MoreHorizontal size={17} /></Button>} items={menu} />
    </div>
    <div className="ticket-meta kitchen-ticket-meta">
      <span>{statusText(order.source)}</span>
      <TicketAge order={order} />
    </div>
    {order.priority && <span className="kitchen-priority"><Flame size={14} aria-hidden="true" /> Priority</span>}
    {order.notes && <div className="ticket-note">{order.notes}</div>}
    {order.rejectionReason && <div className="ticket-note">{order.rejectionReason}</div>}
    <ul className="kitchen-ticket-items">
      {order.items.map(item => <TicketItem key={item.id} item={item} disabled={disabled} allowsChanges={mayEditItems} onChange={() => onChange({ itemId: item.id, completed: !item.completed })} />)}
    </ul>
    <div className="ticket-actions">
      {mayAdvance && <Button disabled={disabled} onClick={() => onChange({ status: lane.next })}>{lane.action}</Button>}
      {!mayAdvance && <Status value={order.status} />}
    </div>
  </article>
}

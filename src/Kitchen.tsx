import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Bell, BellOff, Check, ChefHat, Clock3, Flame, LogOut, MoreHorizontal, Printer, Signal, Ticket, TriangleAlert } from 'lucide-react'
import { useAction, useLive, useRead, errorText } from './client'
import { orderNumber, timeLabel, type Order, type OrderItem, type StaffSession } from './models'
import { StaffGate } from './StaffGate'
import { ActionMenu, Button, Dialog, Empty, Search, Select, Spinner, Status, statusText } from './ui'
import './kitchen.css'

const lanes = [
  { value: 'new', label: 'New orders', action: 'Accept order', next: 'accepted', empty: 'Waiting for new orders' },
  { value: 'accepted', label: 'Accepted', action: 'Start preparing', next: 'preparing', empty: 'No accepted orders' },
  { value: 'preparing', label: 'Preparing', action: 'Mark as ready', next: 'ready', empty: 'Nothing in preparation' },
  { value: 'ready', label: 'Ready to serve', action: 'Mark as served', next: 'served', empty: 'Nothing ready to serve' },
  { value: 'history', label: 'Ticket history', action: '', next: '', empty: 'No matching tickets' },
]

const sourceOptions = [
  { value: 'all', label: 'All sources' }, { value: 'dine_in', label: 'Dine-in' }, { value: 'pos', label: 'Counter' },
  { value: 'takeaway', label: 'Takeaway' }, { value: 'delivery', label: 'Delivery' },
  { value: 'zomato', label: 'Zomato' }, { value: 'swiggy', label: 'Swiggy' },
]

type Change = { status?: string; reason?: string; priority?: boolean; estimateMinutes?: number; itemId?: string; completed?: boolean }
type Overlay = { order: Order; type: 'print' | 'reject' | 'estimate' } | null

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

function TicketItem({ item, disabled, allowsChanges, onChange }: {
  item: OrderItem
  disabled: boolean
  allowsChanges: boolean
  onChange: () => void
}) {
  const customizations = itemCustomizations(item)
  return <li className="ticket-item">
    <div className="kitchen-item-label" data-completed={Boolean(item.completed)}>
      {allowsChanges && <input type="checkbox" checked={Boolean(item.completed)} onChange={onChange} disabled={disabled} aria-label={`Mark ${item.name} ${item.completed ? 'unfinished' : 'complete'}`} />}
      <span><strong>{item.quantity}×</strong> {item.name}</span>
    </div>
    {customizations && <small>{customizations}</small>}
    {item.notes && <small className="ticket-item-note">{item.notes}</small>}
  </li>
}

function KitchenTicket({ order, lane, disabled, canServe, onChange, onOverlay }: {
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

function TicketOverlay({ overlay, busy, error, timezone, onClose, onChange }: {
  overlay: NonNullable<Overlay>
  busy: boolean
  error: string
  timezone: string
  onClose: () => void
  onChange: (change: Change) => Promise<void>
}) {
  const [reason, setReason] = useState('')
  const [estimate, setEstimate] = useState(overlay.order.estimateMinutes || 15)
  const { order, type } = overlay
  const title = type === 'print' ? `Kitchen ticket ${orderNumber(order.number)}` : type === 'estimate' ? 'Set prep time' : 'Reject this order?'
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (type === 'estimate') void onChange({ estimateMinutes: estimate })
    if (type === 'reject' && reason.trim().length >= 2) void onChange({ status: 'rejected', reason: reason.trim() })
  }

  return <Dialog open title={title} className={type === 'print' ? 'print-ticket' : undefined} onOpenChange={open => { if (!open && !busy) onClose() }}>
    {type === 'print' ? <div className="kitchen-print">
      <h2>{orderNumber(order.number)}</h2>
      <p>{order.tableName || statusText(order.source)} <span>{timeLabel(order.createdAt, timezone)}</span></p>
      <ul className="kitchen-ticket-items">
        {order.items.map(item => <TicketItem key={item.id} item={item} disabled allowsChanges={false} onChange={() => {}} />)}
      </ul>
      {order.notes && <p>{order.notes}</p>}
      <Button className="dialog-actions" onClick={() => window.print()}><Printer size={16} /> Print</Button>
    </div> : <form className="form-stack" onSubmit={submit}>
      {type === 'reject' ? <label className="field"><span>Reason shown to the guest</span>
        <textarea required minLength={2} maxLength={300} rows={3} value={reason} onChange={event => setReason(event.target.value)} />
      </label> : <label className="field"><span>Estimated minutes</span>
        <input type="number" required min={1} max={240} value={estimate} onChange={event => setEstimate(Number(event.target.value))} />
      </label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button type="submit" variant={type === 'reject' ? 'destructive' : 'primary'} disabled={busy || (type === 'reject' && reason.trim().length < 2)}>
        {type === 'reject' ? 'Reject order' : 'Save prep time'}
      </Button>
    </form>}
  </Dialog>
}

function KitchenBoard({ session, logout }: { session: StaffSession; logout: () => void }) {
  const [filter, setFilter] = useState('active')
  const [source, setSource] = useState('all')
  const [search, setSearch] = useState('')
  const [sound, setSound] = useState(false)
  const [lastNotice, setLastNotice] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [overlay, setOverlay] = useState<Overlay>(null)
  const audio = useRef<AudioContext | null>(null)
  const seen = useRef<Set<string> | null>(null)
  const inFlight = useRef(new Set<string>())
  const orders = useRead<Order[]>('/kitchen/orders?limit=100')
  const [write] = useAction()
  useLive('staff')

  function chime() {
    const context = audio.current
    if (!context || context.state !== 'running') return
    const oscillator = context.createOscillator()
    const volume = context.createGain()
    const now = context.currentTime
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(645, now)
    oscillator.frequency.setValueAtTime(860, now + .13)
    volume.gain.setValueAtTime(.0001, now)
    volume.gain.exponentialRampToValueAtTime(.18, now + .02)
    volume.gain.exponentialRampToValueAtTime(.0001, now + .3)
    oscillator.connect(volume).connect(context.destination)
    oscillator.start(now)
    oscillator.stop(now + .31)
  }

  useEffect(() => () => {
    const context = audio.current
    audio.current = null
    if (context && context.state !== 'closed') void context.close()
  }, [])

  useEffect(() => {
    if (!orders.data) return
    const incoming = orders.data.filter(order => order.status === 'new')
    const known = seen.current
    if (known) {
      const added = incoming.filter(order => !known.has(order.id))
      if (added.length > 0) {
        setLastNotice(added.length === 1 ? `New kitchen ticket ${orderNumber(added[0].number)}` : `${added.length} new kitchen tickets`)
        if (sound) chime()
      }
    }
    seen.current = new Set([...(known || []), ...orders.data.map(order => order.id)])
  }, [orders.data, sound])

  async function toggleSound() {
    if (sound) {
      setSound(false)
      return
    }
    try {
      audio.current ??= new AudioContext()
      await audio.current.resume()
      setSound(true)
      chime()
    } catch {
      setError('Sound is unavailable on this device.')
    }
  }

  async function changeOrder(order: Order, change: Change, closeOverlay = false) {
    if (inFlight.current.has(order.id)) return
    inFlight.current.add(order.id)
    setPending(new Set(inFlight.current))
    setError('')
    try {
      await write({ path: `/kitchen/orders/${order.id}`, method: 'PATCH', body: change })
      if (closeOverlay) setOverlay(null)
    } catch (failure) {
      setError(errorText(failure))
      void orders.refetch()
    } finally {
      inFlight.current.delete(order.id)
      setPending(new Set(inFlight.current))
    }
  }

  const term = search.trim().toLocaleLowerCase()
  const matches = (orders.data || []).filter(order => {
    if (source !== 'all' && source !== order.source) return false
    return !term || [orderNumber(order.number), order.tableName, ...order.items.map(item => item.name)].some(text => text?.toLocaleLowerCase().includes(term))
  })
  const activeStates = new Set(lanes.slice(0, 4).map(lane => lane.value))
  const visibleLanes = filter === 'active' ? lanes.slice(0, 4) : lanes.filter(lane => lane.value === filter)
  const canServe = ['owner', 'manager', 'waiter', 'cashier'].includes(session.user.role)

  return <main className="kitchen-shell">
    <header className="kitchen-header">
      <div><span className="brand-mark" aria-hidden="true"><ChefHat size={21} /></span><div><strong>{session.cafe.name}</strong><small>Kitchen display</small></div></div>
      <div className="kitchen-tools">
        {canServe && <Button asChild variant="ghost"><Link to="/owner">Owner workspace</Link></Button>}
        <Button variant="ghost" size="icon" aria-label="Sign out" onClick={logout}><LogOut size={18} /></Button>
      </div>
    </header>
    <header className="page-heading kitchen-title">
      <div>
        <h1>Kitchen tickets</h1>
        <p>Move orders from acceptance to service.</p>
      </div>
      <div className="kitchen-tools">
        {!orders.isError && <span className="kitchen-sync"><Signal size={17} aria-hidden="true" /> Live updates</span>}
        <Button variant="secondary" aria-pressed={sound} onClick={() => { void toggleSound() }}>{sound ? <Bell size={16} /> : <BellOff size={16} />} {sound ? 'Sound on' : 'Sound off'}</Button>
      </div>
    </header>
    <div className="kitchen-filter">
      <Search value={search} onChange={setSearch} placeholder="Find a ticket, table or item" />
      <Select value={filter} onValueChange={setFilter} ariaLabel="Ticket status" options={[{ value: 'active', label: 'Active tickets' }, ...lanes.map(lane => ({ value: lane.value, label: lane.label }))]} />
      <Select value={source} onValueChange={setSource} ariaLabel="Order source" options={sourceOptions} />
    </div>
    <div role="status" className="sr-only" aria-live="polite">{lastNotice}</div>
    {error && !overlay && <div className="ticket-note kitchen-alert" role="alert">{error}</div>}
    {orders.isLoading ? <Spinner label="Loading kitchen tickets" /> : orders.isError && !orders.data ? (
      <Empty title="Kitchen tickets are unavailable" icon={<TriangleAlert size={22} />}>
        <p>{errorText(orders.error)}</p><Button variant="secondary" onClick={() => { void orders.refetch() }}>Try again</Button>
      </Empty>
    ) : <div className="kitchen-board" data-single={visibleLanes.length === 1}>
      {visibleLanes.map(lane => {
        const current = matches.filter(order => lane.value === 'history' ? !activeStates.has(order.status) : order.status === lane.value)
        return <section className="kitchen-column" key={lane.value} aria-label={lane.label}>
          <h2>{lane.label}<span className="kitchen-count">{current.length}</span></h2>
          {current.length === 0 && <div className="kitchen-empty"><Ticket size={20} aria-hidden="true" /><p>{term ? 'No matching tickets' : lane.empty}</p></div>}
          {current.map(order => <KitchenTicket key={order.id} order={order} lane={lane} disabled={pending.has(order.id)} canServe={canServe}
            onChange={change => { void changeOrder(order, change) }} onOverlay={type => { setError(''); setOverlay({ order, type }) }} />)}
        </section>
      })}
    </div>}
    {overlay && <TicketOverlay key={overlay.order.id + overlay.type} overlay={overlay} busy={pending.has(overlay.order.id)} error={error} timezone={session.cafe.timezone}
      onClose={() => setOverlay(null)} onChange={change => changeOrder(overlay.order, change, true)} />}
  </main>
}

export default function Kitchen() {
  return <StaffGate portal="kitchen">{(session, logout) => <KitchenBoard session={session} logout={logout} />}</StaffGate>
}

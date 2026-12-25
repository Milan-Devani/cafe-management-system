import { useState, useRef, useEffect } from 'react'
import { ChefHat, LogOut, Signal, Bell, BellOff, TriangleAlert, Ticket } from 'lucide-react'
import { Link } from 'react-router-dom'
import { type StaffSession, type Order, orderNumber } from '../../shared/models'
import { type Overlay, type Change, lanes } from './model'
import { useRead, useAction, useLive, errorText } from '../../shared/api/client'
import { Button, Search, Select, Spinner, Empty } from '../../shared/ui'
import { KitchenTicket } from './KitchenTicket'
import { TicketOverlay } from './TicketOverlay'
import { StaffGate } from '../staff/StaffGate'
import { StaffAlerts } from '../../shared/StaffAlerts'
import { announceHindi } from '../../shared/announcements'
import './kitchen.css'

const sourceOptions = [
  { value: 'all', label: 'All sources' }, { value: 'dine_in', label: 'Dine-in' }, { value: 'pos', label: 'Counter' },
  { value: 'takeaway', label: 'Takeaway' }, { value: 'delivery', label: 'Delivery' },
  { value: 'zomato', label: 'Zomato' }, { value: 'swiggy', label: 'Swiggy' },
]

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
        if (sound) { chime(); announceHindi('नया ऑर्डर आया है') }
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
      announceHindi('आवाज़ चालू है')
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
    <StaffAlerts sound={sound} />
  </main>
}

export default function Kitchen() {
  return <StaffGate portal="kitchen">{(session, logout) => <KitchenBoard session={session} logout={logout} />}</StaffGate>
}

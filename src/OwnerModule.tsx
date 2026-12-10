import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { Armchair, ArrowUpRight, Bell, Check, ClipboardList, Download, Ellipsis, ExternalLink, Plus, Printer, QrCode, Receipt, Trash2 } from 'lucide-react'
import { errorText, money, useAction, useRead } from './client'
import type { Cafe, Category, DashboardData, MenuItem, Order, ServiceRequest, StaffSession, Table } from './models'
import { dateLabel, orderNumber, timeLabel } from './models'
import { ActionMenu, Button, Dialog, Empty, Field, Search, Select, Spinner, Status, statusText } from './ui'
import { RecordCollection, type RecordConfig, type RecordRow, downloadCsv } from './Records'
import { OwnerPayments } from './OwnerPayments'
import { OwnerFulfillment } from './OwnerFulfillment'
import { InventoryOperations } from './InventoryOperations'
import { PartnerIntegrations } from './PartnerIntegrations'
import { CashRegister } from './CashRegister'

const managers = ['owner', 'manager', 'admin']
const headers: Record<string, [string, string]> = {
  orders: ['Live orders', 'Follow tickets from first order to table service.'],
  tables: ['Tables & QR', 'Seat guests, settle table bills and keep the floor ready.'],
  requests: ['Service requests', 'Acknowledge and complete requests from seated guests.'],
  fulfillment: ['Pickup & delivery', 'Track orders through kitchen preparation, handoff and collection.'],
  menu: ['Menu management', 'Edit what guests see when they scan a table QR.'],
  inventory: ['Inventory', 'Track ingredients and the recipes that use them.'],
  customers: ['Customers & rewards', 'Browse verified guest profiles and manage return-visit offers.'],
  reservations: ['Reservations & waitlist', 'Organize upcoming bookings and walk-in parties.'],
  expenses: ['Billing & expenses', 'Record operating expenses and view confirmed income.'],
  'cash-register': ['Cash register', 'Count the drawer and save the daily closing balance.'],
  reports: ['Business reports', 'Review café performance over time and export your numbers.'],
  settings: ['Café settings', 'Manage your café details, dining preferences and staff access.'],
  integrations: ['Delivery integrations', 'View partner connection status and test local kitchen tickets.'],
}

export function OwnerModule({ module: propModule, session }: { module?: string; session: StaffSession }) {
  const params = useParams()
  const module = propModule || params.module || 'orders'
  const [title, subtitle] = headers[module] ?? ['Workspace', '']
  return <div key={module}>
    <header className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div></header>
    {module === 'orders' && <Orders session={session} />}
    {module === 'tables' && <Tables session={session} />}
    {module === 'menu' && <MenuManager cafe={session.cafe} />}
    {module === 'requests' && <Requests session={session} />}
    {module === 'fulfillment' && <OwnerFulfillment session={session} />}
    {module === 'inventory' && <Inventory cafe={session.cafe} />}
    {module === 'customers' && <Customers session={session} />}
    {module === 'reservations' && <Reservations cafe={session.cafe} />}
    {module === 'expenses' && <Finances session={session} />}
    {module === 'cash-register' && <CashRegister cafe={session.cafe}/>}
    {module === 'reports' && <Reports cafe={session.cafe} />}
    {module === 'settings' && <SettingsModule session={session} />}
    {module === 'integrations' && <PartnerIntegrations canManage={session.user.role === 'owner'}/>}
    {!headers[module] && <Empty title="Tool not found"><Button asChild variant="secondary"><Link to="/owner">Back to the workspace</Link></Button></Empty>}
  </div>
}

export function DataState({ loading, error, retry, children }: { loading: boolean; error: unknown; retry: () => unknown; children: ReactNode }) {
  if (loading) return <div className="skeleton" role="status" aria-label="Loading" />
  if (error) return <div className="panel"><Empty title={errorText(error)}><Button variant="secondary" onClick={retry}>Try again</Button></Empty></div>
  return children
}

function TableQr({ table, cafe }: { table: Table; cafe: Cafe }) {
  const [png, setPng] = useState('')
  const [svg, setSvg] = useState('')
  const address = `${window.location.origin}/menu/${encodeURIComponent(table.qrToken ?? '')}`
  useEffect(() => {
    setPng('')
    setSvg('')
    if (!table.qrToken) return
    let active = true
    Promise.all([QRCode.toDataURL(address, { width: 392, margin: 2 }), QRCode.toString(address, { type: 'svg', margin: 2 })]).then(([nextPng, nextSvg]) => {
      if (active) { setPng(nextPng); setSvg(nextSvg) }
    }).catch(() => {})
    return () => { active = false }
  }, [address, table.qrToken])
  if (!table.qrToken) return <Empty title="This table has no active QR" />
  return <>
    <div className="qr-print"><h3>{cafe.name}</h3><p>{table.name}</p>{png ? <img src={png} alt={`Ordering QR for ${table.name}`} /> : <Spinner />}<strong>Scan to order</strong><code>{address}</code></div>
    <div className="dialog-actions">
      <Button asChild variant="ghost"><Link to={`/menu/${encodeURIComponent(table.qrToken)}`} target="_blank">Open menu <ExternalLink size={14} /></Link></Button>
      {png && <Button asChild variant="secondary"><a href={png} download={`${table.name}.png`}>PNG</a></Button>}
      {svg && <Button asChild variant="secondary"><a href={`data:image/svg+xml,${encodeURIComponent(svg)}`} download={`${table.name}.svg`}>SVG</a></Button>}
      <Button disabled={!png} onClick={() => window.print()}><Printer size={16} /> Print</Button>
    </div>
  </>
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timeout = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timeout)
  }, [])
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000))
  return <span className="timer">{minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ''}{minutes % 60}m</span>
}

type TableAction = 'qr' | 'edit' | 'create' | 'seat' | 'close' | 'rotate-qr' | 'clean' | 'bill' | 'remove' | 'ticket'
type Bill = { total: number; paid: number; due: number; tax: number; subtotal: number; status: string; orderCount: number }

function Tables({ session }: { session: StaffSession }) {
  const query = useRead<Table[]>('/owner/tables?limit=100')
  const [params, setParams] = useSearchParams()
  const [selected, setSelected] = useState<{ action: TableAction; id?: string }>()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [error, setError] = useState('')
  const [method, setMethod] = useState('cash')
  const [ticket, setTicket] = useState<Record<string, number>>({})
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID())
  const [save, { isLoading }] = useAction()
  const rows = query.data ?? []
  const table = rows.find((row) => row.id === (selected?.id || params.get('table')))
  const action = selected?.action ?? (table ? table.sessionId ? 'bill' : 'qr' : undefined)
  const bill = useRead<Bill>(table?.sessionId && action === 'bill' ? `/owner/sessions/${table.sessionId}/bill` : null)
  const menu = useRead<MenuItem[]>(action === 'ticket' ? '/owner/menu?limit=100' : null)
  const canEdit = managers.includes(session.user.role)
  const canBill = canEdit || session.user.role === 'cashier'
  const checkoutPath = table?.sessionId && action === 'bill' && canBill ? `/owner/sessions/${table.sessionId}/checkout` : null
  const online = useRead<{ status: string; provider: string } | null>(checkoutPath)
  async function reconcileCheckout(cancel: boolean) {
    setError('')
    try { await save({ path: `${checkoutPath}/reconcile`, body: { cancel } }) }
    catch (failure) { setError(errorText(failure)) }
  }
  function open(next: TableAction, id?: string) {
    setError('')
    setMethod('cash')
    setTicket({})
    setKey(crypto.randomUUID())
    setSelected({ action: next, id })
  }
  function close() {
    setSelected(undefined)
    setError('')
    setParams({}, { replace: true })
  }
  async function operate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const field = (key: string) => String(form.get(key) ?? '')
    const tablePath = table ? `/owner/tables/${table.id}` : '/owner/tables'
    setError('')
    try {
      if (action === 'create' || action === 'edit') {
        await save({ path: tablePath, method: action === 'edit' ? 'PATCH' : 'POST', body: { name: field('name'), number: field('number'), zone: field('zone'), seats: Number(field('seats')) } })
      } else if (action === 'remove') {
        await save({ path: tablePath, method: 'DELETE' })
      } else if (action === 'bill') {
        const value = field('amount')
        await save({ path: `/owner/sessions/${table?.sessionId}/payment`, body: { method, idempotencyKey, amount: value ? Math.round(Number(value) * 100) : undefined } })
      } else if (action === 'ticket') {
        await save({ path: '/owner/orders', body: { tableId: table?.id, sessionId: table?.sessionId, idempotencyKey, items: Object.entries(ticket).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId, quantity })), notes: field('notes') } })
      } else {
        await save({ path: `${tablePath}/${action}`, body: action === 'seat' ? { guests: Number(field('guests')) } : {} })
      }
      close()
    } catch (failure) { setError(errorText(failure)) }
  }
  const titles: Record<TableAction, string> = { qr: 'Table QR', create: 'Add a table', edit: 'Edit table', seat: 'Seat guests', close: 'Close table session', clean: 'Confirm cleaning', 'rotate-qr': 'Replace table QR', bill: 'Table bill', remove: 'Remove table', ticket: 'Add counter order' }
  const filtered = rows.filter((row) => (status === 'all' || row.status === status) && `${row.name} ${row.zone} ${row.number}`.toLowerCase().includes(search.toLowerCase()))
  return <>
    <div className="module-toolbar"><Search value={search} onChange={setSearch} placeholder="Find a table" /><div className="page-actions">
      <Select value={status} options={['all','available','occupied','cleaning','reserved'].map((value) => ({ value, label: value === 'all' ? 'All tables' : statusText(value) }))} onValueChange={setStatus} ariaLabel="Table status" />
      {canEdit && <Button onClick={() => open('create')}><Plus size={16} /> Add table</Button>}
    </div></div>
    <DataState loading={query.isLoading} error={query.error} retry={query.refetch}>
      {filtered.length ? <div className="tables-grid">{filtered.map((row) => <article className="panel table-tile" key={row.id}>
        <div className="table-tile-head"><div><h2>{row.name}</h2><small>{row.zone} · {row.seats} seats</small></div><Armchair size={19} className="muted" /></div>
        <div className="inline-actions"><Status value={row.status} />{row.openedAt && <small className="muted"><Elapsed since={row.openedAt} /></small>}{row.billRequestedAt && <Status value="requested" />}</div>
        <div className="page-actions">
          {row.status === 'available' && <Button size="sm" onClick={() => open('seat', row.id)}>Seat guests</Button>}
          {row.status === 'cleaning' && <Button size="sm" onClick={() => open('clean', row.id)}>Mark clean</Button>}
          {row.sessionId && canBill && <Button size="sm" onClick={() => open('bill', row.id)}><Receipt size={14} /> Bill</Button>}
          <Button size="sm" variant="secondary" onClick={() => open('qr', row.id)}><QrCode size={14} /> QR</Button>
          {(canEdit || row.sessionId) && <ActionMenu trigger={<Button size="sm" variant="ghost" aria-label={`Actions for ${row.name}`}><Ellipsis size={17} /></Button>} items={[
            ...(row.sessionId ? [{ label: 'Add counter order', action: () => open('ticket', row.id) }, { label: 'Close session', action: () => open('close', row.id) }] : []),
            ...(canEdit ? [{ label: 'Edit table', action: () => open('edit', row.id) }, { label: 'Replace QR', action: () => open('rotate-qr', row.id) }, { label: 'Remove table', action: () => open('remove', row.id), danger: true }] : []),
          ]} />}
        </div>
      </article>)}</div> : <div className="panel"><Empty title="No tables match" /></div>}
    </DataState>
    <Dialog open={!!action} onOpenChange={(value) => { if (!value) close() }} title={action ? titles[action] : 'Table'}>
      {action === 'qr' && table && <TableQr table={table} cafe={session.cafe} />}
      {action && action !== 'qr' && <form key={`${action}:${table?.id}`} onSubmit={operate} className="form-stack">
        {(action === 'edit' || action === 'create') && <div className="form-grid">
          <Field label="Table name"><input name="name" defaultValue={table?.name} required /></Field>
          <Field label="Table number"><input name="number" defaultValue={table?.number} required /></Field>
          <Field label="Zone"><input name="zone" defaultValue={table?.zone || 'Main floor'} required /></Field>
          <Field label="Seats"><input name="seats" type="number" min="1" max="100" defaultValue={table?.seats ?? 2} required /></Field>
        </div>}
        {action === 'seat' && <Field label={`Guests at ${table?.name}`}><input name="guests" type="number" min="1" max={table?.seats || 100} defaultValue={table?.seats ?? 2} required /></Field>}
        {action === 'clean' && <p className="muted">Mark {table?.name} available for the next guests.</p>}
        {action === 'close' && <p className="muted">Close the current visit at {table?.name} and move the table to cleaning.</p>}
        {action === 'remove' && <p className="muted">Remove {table?.name} from the floor plan?</p>}
        {action === 'rotate-qr' && <p className="muted">The previous QR for {table?.name} will stop working. Print the new code before the next service.</p>}
        {action === 'bill' && <DataState loading={bill.isLoading} error={bill.error} retry={bill.refetch}>
          {bill.data && <>
            <div><div className="summary-row"><strong>Total</strong><span>{money(bill.data.total, session.cafe.currency)}</span></div><div className="summary-row"><strong>Paid</strong><span>{money(bill.data.paid, session.cafe.currency)}</span></div><div className="summary-row"><strong>Balance due</strong><strong>{money(bill.data.due, session.cafe.currency)}</strong></div></div>
            {online.data && <div className="form-stack">
              <p>This bill has an open online checkout.</p>
              <div className="inline-actions"><Button variant="secondary" disabled={isLoading} onClick={() => void reconcileCheckout(false)}>Check payment</Button>
                <Button variant="secondary" disabled={isLoading} onClick={() => void reconcileCheckout(true)}>Cancel online checkout</Button></div>
            </div>}
            {bill.data.due > 0 && canBill && !online.data && <div className="form-grid">
              <Field label="Amount received"><input name="amount" type="number" min=".01" step=".01" max={bill.data.due / 100} defaultValue={bill.data.due / 100} required /></Field>
              <Field label="Payment method"><Select value={method} onValueChange={setMethod} options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card at counter' }, { value: 'upi', label: 'UPI at counter' }]} /></Field>
            </div>}
          </>}
        </DataState>}
        {action === 'ticket' && <DataState loading={menu.isLoading} error={menu.error} retry={menu.refetch}>
          <div className="counter-items">{menu.data?.filter((item) => item.available).map((item) => <div className="summary-row" key={item.id}><label htmlFor={`qty-${item.id}`}>{item.name} <small className="muted">{money(item.price, session.cafe.currency)}</small></label><input id={`qty-${item.id}`} aria-label={`${item.name} quantity`} type="number" min="0" max="25" value={ticket[item.id] ?? 0} onChange={(event) => setTicket((old) => ({ ...old, [item.id]: Number(event.target.value) }))} /></div>)}</div>
          <Field label="Kitchen notes"><textarea name="notes" maxLength={350} /></Field>
        </DataState>}
        {error && <div className="message-box" role="alert">{error}</div>}
        <div className="dialog-actions"><Button variant="secondary" onClick={close}>Cancel</Button>
          {action !== 'bill' || (canBill && bill.data && bill.data.status !== 'paid' && bill.data.orderCount > 0 && !online.data)
            ? <Button type="submit" variant={['remove','rotate-qr'].includes(action) ? 'destructive' : 'primary'} disabled={isLoading || online.isFetching || (action === 'ticket' && !Object.values(ticket).some((quantity) => quantity > 0))}>{isLoading ? <Spinner /> : action === 'bill' ? bill.data?.due ? 'Record payment' : 'Settle bill' : titles[action]}</Button> : null}
        </div>
      </form>}
    </Dialog>
  </>
}

function Orders({ session }: { session: StaffSession }) {
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState('')
  const query = useRead<Order[]>('/owner/orders?limit=100')
  const [save, { isLoading }] = useAction()
  const rows = query.data ?? []
  const order = rows.find((row) => row.id === params.get('order'))
  const matches = rows.filter((row) => (filter === 'all' || filter === row.status) && `${row.number} ${row.tableName || ''} ${row.customerName || ''}`.toLowerCase().includes(search.toLowerCase()))
  const serve = async (id: string) => {
    setError('')
    try { await save({ path: `/owner/orders/${id}`, method: 'PATCH', body: { status: 'served' } }) }
    catch (failure) { setError(errorText(failure)) }
  }
  return <>
    <div className="module-toolbar"><Search value={search} onChange={setSearch} placeholder="Search orders or tables" /><Select value={filter} onValueChange={setFilter} ariaLabel="Order status" options={['all','new','accepted','preparing','ready','served','completed','rejected','cancelled'].map((value) => ({ value, label: value === 'all' ? 'All statuses' : statusText(value) }))} /></div>
    {error && !order && <div className="message-box" role="alert">{error}</div>}
    <DataState loading={query.isLoading} error={query.error} retry={query.refetch}>
      <div className="panel table-wrap">{matches.length ? <table className="data-table"><thead><tr><th>Order</th><th>Table / source</th><th>Customer</th><th>Status</th><th>Total</th><th>Actions</th></tr></thead>
        <tbody>{matches.map((row) => <tr key={row.id}><td><strong>{orderNumber(row.number)}</strong><small>{dateLabel(row.createdAt)} · {timeLabel(row.createdAt, session.cafe.timezone)}</small></td><td>{row.tableName || statusText(row.source)}</td><td>{row.customerName || '—'}</td><td><Status value={row.status} /></td><td className="money-cell">{money(row.total, session.cafe.currency)}</td><td><div className="inline-actions"><Button variant="ghost" size="sm" onClick={() => { setError(''); setParams({ order: row.id }) }}>View</Button>{row.status === 'ready' && row.tableName && <Button size="sm" onClick={() => serve(row.id)} disabled={isLoading}>Mark served</Button>}</div></td></tr>)}</tbody>
      </table> : <Empty title="No matching orders" />}</div>
    </DataState>
    <Dialog open={!!order} onOpenChange={(value) => { if (!value) setParams({}) }} title={order ? `Order ${orderNumber(order.number)}` : 'Order'} description={order?.tableName || (order && statusText(order.source))}>
      {order && <><Status value={order.status} />{order.items.map((item) => <div key={item.id} className="summary-row"><span>{item.quantity} × {item.name}{item.notes && <small className="muted"> ({item.notes})</small>}</span><span>{money(item.unitPrice * item.quantity, session.cafe.currency)}</span></div>)}<div className="summary-row"><strong>Total</strong><strong>{money(order.total, session.cafe.currency)}</strong></div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {order.status === 'ready' && <div className="dialog-actions">{order.tableName
          ? <Button onClick={() => serve(order.id)} disabled={isLoading}>Mark served</Button>
          : <Button asChild><Link to="/owner/fulfillment">Manage handoff</Link></Button>}</div>}
      </>}
    </Dialog>
  </>
}

function Requests({ session }: { session: StaffSession }) {
  const canEdit = managers.includes(session.user.role)
  const [view, setView] = useState('requests')
  const [filter, setFilter] = useState('active')
  const [error, setError] = useState('')
  const query = useRead<ServiceRequest[]>(view === 'requests' ? '/owner/requests?limit=100' : null)
  const [save, { isLoading }] = useAction()
  const process = async (id: string, status: string) => {
    setError('')
    try { await save({ path: `/owner/requests/${id}`, method: 'PATCH', body: { status } }) }
    catch (failure) { setError(errorText(failure)) }
  }
  const active = ['pending','requested','acknowledged','in_progress']
  const items = (query.data ?? []).filter((item) => filter === 'all' || (filter === 'active' ? active.includes(item.status) : item.status === filter))
  return <>
    {canEdit && <SwitchTabs value={view} onChange={setView} tabs={[['requests','Guest requests'],['types','Request types']]} />}
    {view === 'types' ? <RecordCollection cafe={session.cafe} config={requestTypes} /> : <>
      <div className="module-toolbar"><Select value={filter} onValueChange={setFilter} ariaLabel="Request status" options={[{ value: 'active', label: 'Active requests' }, { value: 'completed', label: 'Completed' }, { value: 'all', label: 'All requests' }]} /></div>
      {error && <div className="message-box" role="alert">{error}</div>}
      <DataState loading={query.isLoading} error={query.error} retry={query.refetch}>
        <div className="panel table-wrap">{items.length ? <table className="data-table"><thead><tr><th>Request</th><th>Table</th><th>Waiting</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {items.map((item) => <tr key={item.id}><td><strong>{item.type}</strong><small>{item.notes}</small></td><td>{item.tableName}</td><td>{active.includes(item.status) ? <Elapsed since={item.createdAt} /> : '—'}</td><td><Status value={item.status} /></td><td className="inline-actions">
            {['pending','requested'].includes(item.status) && <Button variant="secondary" size="sm" onClick={() => process(item.id, 'acknowledged')} disabled={isLoading}>Acknowledge</Button>}
            {active.includes(item.status) && <Button size="sm" onClick={() => process(item.id, 'completed')} disabled={isLoading}><Check size={15} /> Complete</Button>}
          </td></tr>)}
        </tbody></table> : <Empty title="No requests in this view" icon={<Bell size={22} />} />}</div>
      </DataState>
    </>}
  </>
}

function SwitchTabs({ value, onChange, tabs }: { value: string; onChange: (value: string) => void; tabs: [string,string][] }) {
  return <div className="module-tabbar tabbar-spacing" aria-label="Section">{tabs.map(([key, label]) => <Button key={key} variant={key === value ? 'primary' : 'secondary'} size="sm" onClick={() => onChange(key)} aria-pressed={key === value}>{label}</Button>)}</div>
}

const categories: RecordConfig = { path: 'categories', noun: 'category', create: 'Add category', archive: true, fields: [
  { key: 'name', label: 'Category name', required: true }, { key: 'sortOrder', label: 'Display order', kind: 'number', initial: 0 }, { key: 'active', label: 'Visible to guests', kind: 'boolean', initial: true },
], columns: [{ key: 'name', label: 'Category' }, { key: 'sortOrder', label: 'Display order' }, { key: 'active', label: 'Status', kind: 'status' }] }

const requestTypes: RecordConfig = { path: 'request-types', noun: 'request type', create: 'Add request type', archive: true, fields: [
  { key: 'name', label: 'Request name', required: true }, { key: 'icon', label: 'Icon', kind: 'select', options: [['bell','Bell'],['droplets','Water'],['utensils','Cutlery'],['receipt','Bill']], initial: 'bell' },
  { key: 'sortOrder', label: 'Display order', kind: 'number', initial: 0 }, { key: 'active', label: 'Visible to guests', kind: 'boolean', initial: true },
], columns: [{ key: 'name', label: 'Request' }, { key: 'sortOrder', label: 'Display order' }, { key: 'active', label: 'Status', kind: 'status' }] }

function MenuManager({ cafe }: { cafe: Cafe }) {
  const [view, setView] = useState('menu')
  const categoriesQuery = useRead<Category[]>('/owner/categories?limit=100')
  const options = (categoriesQuery.data ?? []).map((category): [string,string] => [category.id, category.name])
  const config: RecordConfig = { path: 'menu', noun: 'menu item', create: 'Add food item', archive: true, duplicate: true, filter: { field: 'categoryId', label: 'All categories', options }, fields: [
    { key: 'name', label: 'Item name', required: true }, { key: 'categoryId', label: 'Category', kind: 'select', options, required: true },
    { key: 'description', label: 'Menu description', kind: 'textarea' }, { key: 'price', label: 'Price', kind: 'money', required: true },
    { key: 'imageUrl', label: 'Photo URL', kind: 'url' }, { key: 'prepMinutes', label: 'Preparation (minutes)', kind: 'number', initial: 12, min: 1 },
    { key: 'dietary', label: 'Dietary labels, separated by commas', kind: 'list' }, { key: 'allergens', label: 'Allergens, separated by commas', kind: 'list' },
    { key: 'available', label: 'Available to order', kind: 'boolean', initial: true }, { key: 'featured', label: 'Featured on guest menu', kind: 'boolean', initial: false },
    { key: 'variants', label: 'Variants', kind: 'options' }, { key: 'addons', label: 'Add-ons', kind: 'options' },
  ], columns: [
    { key: 'name', label: 'Menu item', kind: 'image' }, { key: 'categoryId', label: 'Category', values: options }, { key: 'price', label: 'Price', kind: 'money' }, { key: 'available', label: 'Availability', kind: 'status' },
  ] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['menu','Menu items'],['categories','Categories']]} />{view === 'menu' ? <RecordCollection key="menu" cafe={cafe} config={config} /> : <RecordCollection key="category" cafe={cafe} config={categories} />}</>
}

const ingredients: RecordConfig = { path: 'inventory', noun: 'ingredient', create: 'Add ingredient', fields: [
  { key: 'name', label: 'Ingredient name', required: true }, { key: 'unit', label: 'Unit of measure', required: true },
  { key: 'stock', label: 'Current stock', kind: 'number', step: .001, initial: 0 }, { key: 'minimumStock', label: 'Low-stock threshold', kind: 'number', step: .001, initial: 0 },
  { key: 'unitCost', label: 'Cost per unit', kind: 'money', initial: 0 },
], columns: [{ key: 'name', label: 'Ingredient' }, { key: 'stock', label: 'In stock' }, { key: 'unit', label: 'Unit' }, { key: 'minimumStock', label: 'Low-stock threshold' }, { key: 'unitCost', label: 'Cost per unit', kind: 'money' }] }

function Inventory({ cafe }: { cafe: Cafe }) {
  const [view, setView] = useState('inventory')
  const products = useRead<MenuItem[]>(view === 'recipes' ? '/owner/menu?limit=100' : null)
  const stocks = useRead<RecordRow[]>(view === 'recipes' ? '/owner/inventory?limit=100' : null)
  const menuOptions = (products.data ?? []).map((item): [string,string] => [item.id, item.name])
  const stockOptions = (stocks.data ?? []).map((item): [string,string] => [item.id, String(item.name)])
  const recipes: RecordConfig = { path: 'recipes', noun: 'recipe ingredient', create: 'Add recipe ingredient', fields: [
    { key: 'menuItemId', label: 'Menu item', kind: 'select', options: menuOptions, required: true },
    { key: 'inventoryItemId', label: 'Ingredient', kind: 'select', options: stockOptions, required: true },
    { key: 'quantity', label: 'Quantity used per item', kind: 'number', min: .001, step: .001, required: true },
  ], columns: [{ key: 'menuItemId', label: 'Menu item', values: menuOptions }, { key: 'inventoryItemId', label: 'Ingredient', values: stockOptions }, { key: 'quantity', label: 'Quantity used' }] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['inventory','Ingredients'],['recipes','Recipe ingredients'],['suppliers','Suppliers'],
    ['purchases','Purchase orders'],['batches','Stock batches'],['movements','Movements'],['forecast','Forecast']]} />
    {['inventory','recipes'].includes(view) ? <RecordCollection key={view} config={view === 'inventory' ? ingredients : recipes} cafe={cafe} />
      : <InventoryOperations key={view} view={view} cafe={cafe}/>}</>
}

function Reservations({ cafe }: { cafe: Cafe }) {
  const [view, setView] = useState('reservations')
  const floor = useRead<Table[]>('/owner/tables?limit=100')
  const reservation = view === 'reservations'
  const status = reservation ? ['pending','confirmed','seated','cancelled','no_show'] : ['waiting','notified','seated','cancelled','no_show']
  const viewConfig: RecordConfig = { path: view, noun: reservation ? 'reservation' : 'party', create: reservation ? 'Add reservation' : 'Add party', fields: [
    { key: 'name', label: 'Guest name', required: true }, { key: 'phone', label: 'Phone', kind: 'tel' },
    { key: 'guests', label: 'Guests', kind: 'number', initial: 2, min: 1 },
    ...(reservation ? [{ key: 'startsAt', label: 'Booking date and time', kind: 'datetime' as const, required: true }, {
      key: 'tableId', label: 'Assigned table', kind: 'select' as const, options: (floor.data ?? []).map((item): [string,string] => [item.id, item.name]),
    }] : []),
    { key: 'status', label: 'Status', kind: 'select', options: status.map((value) => [value, statusText(value)]), initial: status[0] },
    { key: 'notes', label: 'Notes', kind: 'textarea' },
  ], columns: [{ key: 'name', label: 'Guest' }, { key: 'guests', label: 'Guests' },
    ...(reservation ? [{ key: 'startsAt', label: 'Booking', kind: 'datetime' as const }] : []), { key: 'status', label: 'Status', kind: 'status' }] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['reservations','Reservations'],['waitlist','Waitlist']]} /><RecordCollection key={view} config={viewConfig} cafe={cafe} /></>
}

function Finances({ session }: { session: StaffSession }) {
  const cafe = session.cafe
  const [view, setView] = useState('expenses')
  const expenses: RecordConfig = { path: 'expenses', noun: 'expense', create: 'Add expense', fields: [
    { key: 'category', label: 'Expense category', required: true }, { key: 'amount', label: 'Amount', kind: 'money', min: .01, required: true },
    { key: 'spentAt', label: 'Date paid', kind: 'date', initial: new Date().toISOString().slice(0,10) }, { key: 'description', label: 'Description', kind: 'textarea' },
  ], columns: [{ key: 'category', label: 'Expense' }, { key: 'description', label: 'Description' }, { key: 'spentAt', label: 'Paid on', kind: 'date' }, { key: 'amount', label: 'Amount', kind: 'money' }] }
  const income:RecordConfig={ path:'income',noun:'income record',create:'Add other income',
    fields:[{key:'category',label:'Income category',required:true},{key:'description',label:'Description',required:true},
      {key:'amount',label:'Amount',kind:'money',min:.01,required:true},{key:'earnedAt',label:'Date received',kind:'date',required:true},
      {key:'method',label:'Method',kind:'select',options:['cash','upi','card','bank_transfer'].map((method)=>[method,statusText(method)]),initial:'cash'}],
    columns:[{key:'category',label:'Category'},{key:'description',label:'Description'},{key:'earnedAt',label:'Date',kind:'date'},
      {key:'method',label:'Method',kind:'status'},{key:'amount',label:'Amount',kind:'money'}] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['expenses','Expenses'],['income','Other income'],['payments','Payments & refunds']]} />
    {view === 'payments' ? <OwnerPayments session={session} /> : <RecordCollection key={view} config={view === 'expenses' ? expenses : income} cafe={cafe} />}</>
}

function Reports({ cafe }: { cafe: Cafe }) {
  const [period, setPeriod] = useState('7')
  const query = useRead<Pick<DashboardData,'revenueTrend'> & {
    costs?: { expenses: number; ingredients: number; tax: number; discounts: number; refunds: number; otherIncome: number }
    paymentMethods?: { method: string; payments: number; amount: number }[]
    expenseCategories?: { category: string; amount: number }[]
  }>(`/owner/reports?days=${period}`)
  const data = query.data?.revenueTrend ?? []
  const total = data.reduce((sum, row) => sum + Number(row.revenue), 0)
  const tickets = data.reduce((sum, row) => sum + Number(row.orders), 0)
  return <>
    <div className="module-toolbar"><Select value={period} onValueChange={setPeriod} ariaLabel="Reporting period" options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }]} />
      <Button variant="secondary" disabled={!data.length} onClick={() => downloadCsv(`daily-sales-${period}.csv`, [['Date','Confirmed sales','Orders'], ...data.map((row) => [row.date, Number(row.revenue) / 100, row.orders])])}><Download size={16} /> Export sales CSV</Button></div>
    <DataState loading={query.isLoading} error={query.error} retry={query.refetch}>
      <div className="stats-grid">{[
        ['Confirmed sales', money(total,cafe.currency)],
        ['Orders', tickets],
        ['Operating expenses', money(query.data?.costs?.expenses,cafe.currency)],
        ['Ingredient cost', money(query.data?.costs?.ingredients,cafe.currency)],
        ['Refunds', money(query.data?.costs?.refunds,cafe.currency)],
        ['Receipts less refunds', money(total-(query.data?.costs?.refunds ?? 0),cafe.currency)],
        ['Other income', money(query.data?.costs?.otherIncome,cafe.currency)],
      ].map(([label, value]) => <div className="metric" key={label}><div className="metric-label">{label}</div><div className="metric-value">{value}</div></div>)}</div>
      <div className="panel table-wrap">{data.length ? <table className="data-table"><thead><tr><th>Service date</th><th>Orders</th><th>Confirmed sales</th></tr></thead><tbody>{[...data].reverse().map((row) => <tr key={row.date}><td>{dateLabel(row.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>{row.orders}</td><td className="money-cell">{money(row.revenue,cafe.currency)}</td></tr>)}</tbody></table> : <Empty title="No sales in this date range" />}</div>
      <div className="form-grid report-breakdown">
        <section className="panel editing-panel"><h2>Payment methods</h2>{query.data?.paymentMethods?.length
          ? query.data.paymentMethods.map((entry) => <div className="summary-row" key={entry.method}><span>{statusText(entry.method)} <small className="muted">({entry.payments})</small></span><strong>{money(entry.amount,cafe.currency)}</strong></div>)
          : <p className="muted">No payments in this date range.</p>}</section>
        <section className="panel editing-panel"><h2>Expenses by category</h2>{query.data?.expenseCategories?.length
          ? query.data.expenseCategories.map((entry) => <div className="summary-row" key={entry.category}><span>{entry.category}</span><strong>{money(entry.amount,cafe.currency)}</strong></div>)
          : <p className="muted">No expenses in this date range.</p>}</section>
      </div>
    </DataState>
  </>
}

function Customers({ session }: { session: StaffSession }) {
  const cafe = session.cafe
  const marketingOnly = session.user.role === 'marketing'
  const [view, setView] = useState(marketingOnly ? 'campaigns' : 'customers')
  const menu = useRead<MenuItem[]>(view === 'rewards' ? '/owner/menu?limit=100' : null)
  const options = (menu.data ?? []).map((item): [string,string] => [item.id,item.name])
  const config: RecordConfig = view === 'rewards' ? { path: 'rewards', noun: 'reward', create: 'Add complimentary rule', archive: true, fields: [
    { key: 'name', label: 'Offer name', required: true }, { key: 'menuItemId', label: 'Complimentary item', kind: 'select', options, required: true },
    { key: 'minVisits', label: 'Minimum completed visits', kind: 'number', initial: 1 }, { key: 'minSpend', label: 'Minimum spend', kind: 'money', initial: 0 },
    { key: 'expiresAt', label: 'Expiry', kind: 'datetime' }, { key: 'enabled', label: 'Offer enabled', kind: 'boolean', initial: true },
  ], columns: [{ key: 'name', label: 'Offer' }, { key: 'menuItemId', label: 'Item', values: options }, { key: 'minVisits', label: 'Completed visits' }, { key: 'enabled', label: 'Status', kind: 'status' }] }
    : view === 'campaigns' ? { path: 'campaigns', noun: 'campaign', create: 'Add campaign', fields: [
      { key: 'name', label: 'Campaign name', required: true }, { key: 'templateName', label: 'Approved WhatsApp template name', required: true },
      { key: 'templateLanguage', label: 'Template language code', initial: 'en' }, { key: 'inactivityDays', label: 'Days since last visit', initial: 30, min: 1, kind: 'number' },
      { key: 'status', label: 'Campaign status', kind: 'select', options: [['draft','Draft'],['active','Active'],['paused','Paused']], initial: 'draft' },
    ], columns: [{ key: 'name', label: 'Campaign' }, { key: 'templateName', label: 'Template' }, { key: 'inactivityDays', label: 'Inactivity (days)' }, { key: 'status', label: 'Status', kind: 'status' }] }
    : { path: 'customers', noun: 'customer', readOnly: true, detail: true, fields: [], columns: [
      { key: 'name', label: 'Customer' }, { key: 'phone', label: 'Mobile' }, { key: 'visits', label: 'Visits' }, { key: 'points', label: 'Points' },
      { key: 'lastVisitAt', label: 'Last visit', kind: 'date' }, { key: 'marketingConsent', label: 'WhatsApp consent', kind: 'yesno' },
    ] }
  return <>{!marketingOnly && <SwitchTabs value={view} onChange={setView} tabs={[['customers','Customer directory'],['rewards','Complimentary rules'],['campaigns','WhatsApp campaigns']]} />}<RecordCollection key={view} config={config} cafe={cafe} /></>
}

function SettingsModule({ session }: { session: StaffSession }) {
  const [tab, setTab] = useState('settings')
  const [provider, setProvider] = useState<string>()
  const entity = useRead<Cafe & { taxBps: number }>('/owner/settings')
  const [save, { isLoading }] = useAction()
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>()
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setFeedback(undefined)
    try {
      await save({ path: '/owner/settings', method: 'PATCH', body: {
        name: String(form.get('name')), description: String(form.get('description')), logoUrl: String(form.get('logoUrl') || '') || null,
        taxBps: Math.round(Number(form.get('tax')) * 100),
        settings: { ...entity.data?.settings,
          welcomeMessage: String(form.get('welcomeMessage')), emailRequired: form.get('emailRequired') === 'on',
          loyaltyEnabled: form.get('loyaltyEnabled') === 'on', pointsPerHundred: Number(form.get('pointsPerHundred')),
          pointValue: Math.round(Number(form.get('pointValue')) * 100),
          partialPayments: form.get('partialPayments') === 'on',
          onlinePaymentProvider: provider ?? entity.data?.settings?.onlinePaymentProvider ?? 'disabled',
          takeawayEnabled: form.get('takeawayEnabled') === 'on',
          deliveryEnabled: form.get('deliveryEnabled') === 'on',
          reactivationEnabled: form.get('reactivationEnabled') === 'on',
        },
      } })
      setFeedback({ error: false, message: 'Café settings saved.' })
    } catch (error) { setFeedback({ error: true, message: errorText(error) }) }
  }
  return <>
    {session.user.role === 'owner' && <SwitchTabs value={tab} onChange={setTab} tabs={[['settings','Business details'],['staff','Staff accounts']]} />}
    {tab === 'staff' ? <RecordCollection cafe={session.cafe} config={staffConfig} /> :
      <DataState loading={entity.isLoading} error={entity.error} retry={entity.refetch}>
        {entity.data && <form className="panel editing-panel form-stack" onSubmit={update}>
          <h2>Business details</h2>
          <div className="form-grid">
            <Field label="Café name"><input name="name" defaultValue={entity.data.name} required /></Field>
            <Field label="Logo URL"><input name="logoUrl" type="url" defaultValue={entity.data.logoUrl} /></Field>
            <Field label="Description"><textarea name="description" defaultValue={entity.data.description} /></Field>
            <Field label="Guest menu welcome message"><textarea name="welcomeMessage" defaultValue={String(entity.data.settings?.welcomeMessage ?? '')} /></Field>
            <Field label="Tax percentage"><input name="tax" type="number" min="0" max="100" step=".01" defaultValue={(entity.data.taxBps ?? 0) / 100} /></Field>
            <Field label={`Points per ${money(10000,entity.data.currency)} spent`}><input name="pointsPerHundred" type="number" min="0" max="1000" defaultValue={Number(entity.data.settings?.pointsPerHundred ?? 10)} /></Field>
            <Field label="Redemption value per point"><input name="pointValue" type="number" min="0" max="100" step=".01" defaultValue={Number(entity.data.settings?.pointValue ?? 100) / 100} /></Field>
            <Field label="Online checkout"><Select value={provider ?? String(entity.data.settings?.onlinePaymentProvider ?? 'disabled')} onValueChange={setProvider}
              ariaLabel="Online checkout" options={[{ value: 'disabled', label: 'Disabled' }, { value: 'razorpay', label: 'Razorpay' }, { value: 'cashfree', label: 'Cashfree' }]} /></Field>
          </div>
          <div className="form-grid"><label className="inline-actions"><input type="checkbox" name="emailRequired" defaultChecked={!!entity.data.settings?.emailRequired} /> Require guest email</label><label className="inline-actions"><input type="checkbox" name="loyaltyEnabled" defaultChecked={entity.data.settings?.loyaltyEnabled !== false} /> Award loyalty points</label></div>
          <div className="form-grid"><label className="inline-actions"><input type="checkbox" name="partialPayments" defaultChecked={entity.data.settings?.partialPayments !== false} /> Allow partial payments</label><label className="inline-actions"><input type="checkbox" name="reactivationEnabled" defaultChecked={entity.data.settings?.reactivationEnabled !== false} /> Run active reactivation campaigns</label></div>
          <div className="form-grid"><label className="inline-actions"><input type="checkbox" name="takeawayEnabled" defaultChecked={entity.data.settings?.takeawayEnabled !== false} /> Accept pickup orders</label><label className="inline-actions"><input type="checkbox" name="deliveryEnabled" defaultChecked={entity.data.settings?.deliveryEnabled === true} /> Accept delivery orders</label></div>
          {feedback && <p className={feedback.error ? 'form-error' : 'muted'} role="status">{feedback.message}</p>}
          {session.user.role === 'owner' && <div className="dialog-actions"><Button type="submit" disabled={isLoading}>{isLoading ? <Spinner /> : 'Save settings'}</Button></div>}
        </form>}
      </DataState>}
  </>
}

const staffConfig: RecordConfig = {
  path: 'staff', noun: 'staff account', create: 'Invite staff', noRemove: true, noSearch: true, fields: [
    { key: 'name', label: 'Name', required: true },
    { key: 'email', label: 'Email', required: true, createOnly: true },
    { key: 'role', label: 'Role', kind: 'select', required: true, options: ['owner','manager','kitchen','chef','waiter','cashier','accountant','inventory','delivery','marketing'].map((role) => [role,statusText(role)]) },
    { key: 'active', label: 'Account active', kind: 'boolean', initial: true, editOnly: true },
  ],
  columns: [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'role', label: 'Role', kind: 'status' }, { key: 'active', label: 'Access', kind: 'status' }],
}

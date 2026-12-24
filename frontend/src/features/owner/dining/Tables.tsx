import { useState, useEffect, type FormEvent } from 'react'
import QRCode from 'qrcode'
import { useSearchParams } from 'react-router-dom'
import { ExternalLink, Printer, Plus, Armchair, Receipt, QrCode, Ellipsis } from 'lucide-react'
import type { Table, Cafe, StaffSession, MenuItem } from '../../../shared/models'
import { Empty, Spinner, Button, Search, Select, statusText, Status, ActionMenu, Dialog, Field } from '../../../shared/ui'
import { useRead, useAction, errorText, money } from '../../../shared/api/client'
import { canManageOwnerWorkspace } from '../permissions'
import { DataState } from '../OwnerControls'
import { Elapsed } from './Elapsed'

function TableQr({ table, cafe }: { table: Table; cafe: Cafe }) {
  const [png, setPng] = useState('')
  const [svg, setSvg] = useState('')
  const address = new URL(`/menu/${encodeURIComponent(table.qrToken ?? '')}`, import.meta.env.VITE_QR_ORIGIN || window.location.origin).href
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
      <Button asChild variant="ghost"><a href={address} target="_blank" rel="noreferrer">Open menu <ExternalLink size={14} /></a></Button>
      {png && <Button asChild variant="secondary"><a href={png} download={`${table.name}.png`}>PNG</a></Button>}
      {svg && <Button asChild variant="secondary"><a href={`data:image/svg+xml,${encodeURIComponent(svg)}`} download={`${table.name}.svg`}>SVG</a></Button>}
      <Button disabled={!png} onClick={() => window.print()}><Printer size={16} /> Print</Button>
    </div>
  </>
}

type TableAction = 'qr' | 'edit' | 'create' | 'seat' | 'close' | 'rotate-qr' | 'clean' | 'bill' | 'remove' | 'ticket'
type Bill = { total: number; paid: number; due: number; tax: number; subtotal: number; status: string; orderCount: number }

export function Tables({ session }: { session: StaffSession }) {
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
  const canEdit = canManageOwnerWorkspace(session.user.role)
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

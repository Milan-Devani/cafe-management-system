import { useSearchParams, Link } from 'react-router-dom'
import { useState } from 'react'
import { type StaffSession, type Order, orderNumber, dateLabel, timeLabel } from '../../../shared/models'
import { useRead, useAction, errorText, money } from '../../../shared/api/client'
import { Search, Select, statusText, Status, Button, Empty, Dialog } from '../../../shared/ui'
import { DataState } from '../OwnerControls'

export function Orders({ session }: { session: StaffSession }) {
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

import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { type RecordConfig, RecordCollection } from '../records/RecordCollection'
import { type StaffSession, type MenuItem, orderNumber, timeLabel } from '../../../shared/models'
import { useRead, useAction, errorText, money } from '../../../shared/api/client'
import { Field, Select, Button, Search, Spinner, Empty, statusText, Status, Dialog } from '../../../shared/ui'

type Row = { id: string; channel: string; status: string; orderId: string; number: string; orderStatus: string; settled: boolean;
  total: number; paid: number; customerName?: string; customerPhone?: string; customerAddress?: string; postalCode?: string;
  pickupAt?: string; driverId?: string; driverName?: string; statusReason?: string }
type Driver = { id: string; name: string }

const zones: RecordConfig = { path: 'delivery-zones', noun: 'delivery zone', create: 'Add delivery zone', noRemove: true, noSearch: true,
  fields: [{ key: 'name', label: 'Area name', required: true }, { key: 'postalPrefix', label: 'Postal code prefix', required: true },
    { key: 'fee', label: 'Delivery fee', kind: 'money', required: true }, { key: 'minimumOrder', label: 'Minimum food order', kind: 'money', required: true },
    { key: 'active', label: 'Accept deliveries', kind: 'boolean', initial: true }],
  columns: [{ key: 'name', label: 'Delivery zone' }, { key: 'postalPrefix', label: 'Postal prefix' }, { key: 'fee', label: 'Fee', kind: 'money' },
    { key: 'minimumOrder', label: 'Minimum order', kind: 'money' }, { key: 'active', label: 'Status', kind: 'status' }],
}

function CounterTicket({ session, close }: { session: StaffSession; close: () => void }) {
  const catalog = useRead<MenuItem[]>('/owner/menu?limit=250')
  const [channel,setChannel] = useState('takeaway')
  const [cart,setCart] = useState<Record<string,{quantity:number;variantId?:string}>>({})
  const [error,setError] = useState('')
  const [id] = useState(() => crypto.randomUUID())
  const [act,{isLoading}] = useAction()
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError('')
    const pickup = String(form.get('pickupAt') ?? '')
    try {
      await act({ path:'/owner/fulfillment/orders', body: { channel,idempotencyKey:id,items:Object.entries(cart)
        .filter(([,entry]) => entry.quantity > 0).map(([itemId,entry]) => ({ itemId,...entry })),
        notes:String(form.get('notes') ?? ''), fulfillment: channel === 'delivery'
          ? { address:String(form.get('address')),postalCode:String(form.get('postalCode')) }
          : { pickupAt: pickup ? new Date(pickup).toISOString() : undefined },
      } })
      close()
    } catch (failure) { setError(errorText(failure)) }
  }
  return <form className="form-stack" onSubmit={create}>
    <Field label="Order type"><Select value={channel} onValueChange={setChannel} options={[{ value:'takeaway',label:'Pickup' },{ value:'delivery',label:'Delivery' }]} ariaLabel="Order type"/></Field>
    {channel === 'delivery' ? <div className="form-grid">
      <Field label="Delivery address"><input required name="address" minLength={8} /></Field><Field label="Postal code"><input required name="postalCode" /></Field>
    </div> : <Field label="Scheduled pickup"><input name="pickupAt" type="datetime-local" /></Field>}
    {catalog.isError && <p className="form-error">{errorText(catalog.error)}</p>}
    <div className="counter-items">{catalog.data?.filter((item) => item.available).map((item) => {
      const current = cart[item.id] ?? { quantity: 0 }
      return <div className="summary-row" key={item.id}>
        <span>{item.name} <small className="muted">{money(item.price,session.cafe.currency)}</small></span>
        {item.variants.length > 0 && current.quantity > 0 && <Select value={current.variantId || 'standard'}
          onValueChange={(value) => setCart({ ...cart,[item.id]:{ ...current,variantId:value === 'standard' ? undefined : value } })}
          ariaLabel={`${item.name} size`} options={[{value:'standard',label:'Standard'},...item.variants.map((v) => ({value:v.id,label:v.name}))]}/>}
        <input aria-label={`${item.name} quantity`} type="number" min={0} max={30} value={current.quantity}
          onChange={(event) => setCart({ ...cart,[item.id]:{ ...current,quantity:Number(event.target.value) } })} />
      </div>
    })}</div>
    <Field label="Order notes"><textarea name="notes" maxLength={500}/></Field>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="dialog-actions"><Button variant="secondary" onClick={close}>Cancel</Button>
      <Button type="submit" disabled={isLoading || !Object.values(cart).some((item) => item.quantity > 0)}>Send to kitchen</Button></div>
  </form>
}

export function OwnerFulfillment({ session }: { session: StaffSession }) {
  const [view,setView] = useState('orders')
  const [search,setSearch] = useState('')
  const [channel,setChannel] = useState('all')
  const [selected,setSelected] = useState<string>()
  const [creating,setCreating] = useState(false)
  const [move,setMove] = useState('failed')
  const [error,setError] = useState('')
  const [reason,setReason] = useState('')
  const [key,setKey] = useState('')
  const [method,setMethod] = useState('cash')
  const [act,{isLoading}] = useAction()
  const driver = session.user.role === 'delivery'
  const manager = ['owner','manager'].includes(session.user.role)
  const canCollect = session.user.role !== 'waiter'
  const query = useRead<Row[]>(view === 'orders' ? '/owner/fulfillment' : null)
  const drivers = useRead<Driver[]>(!driver && view === 'orders' ? '/owner/fulfillment/drivers' : null)
  const row = query.data?.find((item) => item.id === selected)
  const rows = (query.data ?? []).filter((item) => (channel === 'all' || item.channel === channel) && [item.number,item.customerName,item.driverName,item.postalCode].some((term) => term?.toLowerCase().includes(search.toLowerCase())))
  function pick(item: Row) {
    setSelected(item.id)
    setError('')
    setReason('')
    setMove(item.status === 'queued' ? 'cancelled' : 'failed')
    setKey(crypto.randomUUID())
    setMethod('cash')
  }
  async function change(body: Record<string,unknown>, payment = false) {
    if (!row) return
    setError('')
    try { await act({ path:`/owner/fulfillment/${row.id}${payment ? '/payment' : ''}`,method:payment ? 'POST' : 'PATCH',body }) }
    catch (failure) { setError(errorText(failure)) }
  }
  const displayStatus = (item: Row) => item.status === 'queued' ? item.orderStatus : item.status
  return <>
    {manager && <div className="module-tabbar tabbar-spacing">
      <Button variant={view === 'orders' ? 'primary' : 'secondary'} onClick={() => setView('orders')}>Pickup & delivery</Button>
      <Button variant={view === 'zones' ? 'primary' : 'secondary'} onClick={() => setView('zones')}>Delivery zones</Button>
    </div>}
    {view === 'zones' ? <RecordCollection cafe={session.cafe} config={zones}/> : <>
      <div className="module-toolbar"><Search placeholder="Search orders or postal codes" value={search} onChange={setSearch}/>
        <div className="page-actions">
          <Select value={channel} onValueChange={setChannel} ariaLabel="Order channel" options={[{ value:'all',label:'All channels' },
            {value:'takeaway',label:'Pickup'},{value:'delivery',label:'Delivery'},{value:'zomato',label:'Zomato'},{value:'swiggy',label:'Swiggy'}]}/>
          {!driver && <Button onClick={() => setCreating(true)}>Create order</Button>}
        </div>
      </div>
      {query.isLoading ? <Spinner/> : query.isError ? <Empty title="Orders are unavailable"><Button onClick={() => void query.refetch()}>Try again</Button></Empty>
        : <div className="panel table-wrap"><table className="data-table"><thead><tr><th>Order</th><th>Channel</th><th>Guest</th><th>Status</th><th>Due</th><th></th></tr></thead>
          <tbody>{rows.map((item) => <tr key={item.id}><td><strong>{orderNumber(item.number)}</strong></td><td>{statusText(item.channel)}</td>
            <td>{item.customerName ?? 'Counter guest'}</td><td><Status value={displayStatus(item)}/></td>
            <td className="money-cell">{money(item.total-item.paid,session.cafe.currency)}</td><td><Button variant="secondary" size="sm" onClick={() => pick(item)}>View order</Button></td></tr>)}</tbody></table>
          {!rows.length && <Empty title="No matching orders" />}
        </div>}
    </>}
    <Dialog open={creating} onOpenChange={setCreating} title="Create pickup or delivery order">
      {creating && <CounterTicket session={session} close={() => setCreating(false)}/>}
    </Dialog>
    <Dialog open={Boolean(row)} onOpenChange={(open) => { if (!open) setSelected(undefined) }} title={row ? orderNumber(row.number) : 'Order'}>
      {row && <div className="form-stack">
        <div className="inline-actions"><Status value={displayStatus(row)}/><span>{row.customerName}</span></div>
        {row.customerAddress && <p>{row.customerAddress}, {row.postalCode} {row.customerPhone && <a href={`tel:${row.customerPhone}`}>{row.customerPhone}</a>}</p>}
        {row.pickupAt && <p>Scheduled pickup at {timeLabel(row.pickupAt,session.cafe.timezone)}</p>}
        {row.statusReason && <p>{row.statusReason}</p>}
        {row.driverName && <p>Assigned to {row.driverName}</p>}
        {!driver && row.channel === 'delivery' && ['queued','failed'].includes(row.status) && <Field label="Assign driver">
          <Select value={row.driverId ?? ''} ariaLabel="Assign driver" disabled={isLoading} onValueChange={(driverId) => void change({ driverId })}
            options={(drivers.data ?? []).map((person) => ({value:person.id,label:person.name}))}/>
        </Field>}
        <div className="inline-actions">
          {row.orderStatus === 'ready' && row.status === 'queued' && row.channel === 'delivery' && row.driverId && <Button disabled={isLoading} onClick={() => void change({status:'out_for_delivery'})}>Out for delivery</Button>}
          {row.orderStatus === 'ready' && row.status === 'queued' && row.channel !== 'delivery' && !driver && <Button disabled={isLoading} onClick={() => void change({status:'collected'})}>Confirm pickup</Button>}
          {row.status === 'out_for_delivery' && <Button disabled={isLoading} onClick={() => void change({status:'delivered'})}>Confirm delivery</Button>}
          {row.status === 'failed' && !driver && <Button disabled={isLoading} onClick={() => void change({status:'queued'})}>Return to queue</Button>}
          {!driver && <Button asChild variant="ghost"><Link to={`/owner/orders?order=${row.orderId}`}>Open kitchen ticket</Link></Button>}
        </div>
        {row.status === 'out_for_delivery' && <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void change({status:move,reason}) }}>
          <Field label="Delivery issue"><input minLength={2} maxLength={160} required value={reason} onChange={(event) => { setMove('failed'); setReason(event.target.value) }}/></Field>
          <Button variant="secondary" disabled={isLoading} type="submit">Record failed delivery</Button>
        </form>}
        {canCollect && ['delivered','collected'].includes(row.status) && !row.settled && <div className="form-grid">
          {!driver && <Field label="Method"><Select value={method} onValueChange={setMethod} ariaLabel="Fulfillment payment method"
            options={[{ value:'cash',label:'Cash' },{ value:'card',label:'Card' },{ value:'upi',label:'UPI' }]}/></Field>}
          <Button disabled={isLoading} onClick={() => void change({method,idempotencyKey:key},true)}>
            {row.total === row.paid ? 'Settle bill' : `Record ${money(row.total-row.paid,session.cafe.currency)} collected`}
          </Button>
        </div>}
        {row.settled && <Status value="paid" />}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>}
    </Dialog>
  </>
}

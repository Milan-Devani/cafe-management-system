import { useState } from 'react'
import { Wallet, ShoppingBag, LayoutGrid, UserRound, CalendarDays, ArrowUpRight, Receipt, Armchair, Coffee } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ResponsiveContainer, AreaChart, CartesianGrid, XAxis, YAxis, Tooltip, Area } from 'recharts'
import { type Table, type Cafe, type DashboardData, dateLabel, orderNumber, timeLabel } from '../../shared/models'
import { useRead, money } from '../../shared/api/client'
import { Button, Empty, Select, statusText, Status } from '../../shared/ui'

const periods = [{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }]
const sampleImages: [RegExp, string][] = [
  [/espresso/i, 'espresso'], [/cappuccino|latte/i, 'cappuccino'], [/brownie/i, 'brownie'],
  [/pizza/i, 'pizza'], [/croissant/i, 'croissant'], [/avocado/i, 'avocado-toast'], [/cold coffee|iced coffee/i, 'cold-coffee'],
  [/pasta|rigatoni/i, 'pasta'], [/lemon/i, 'lemon-cooler'],
]

function shortTable(table: Table) {
  const value = String(table.number ?? table.name)
  const digits = value.match(/\d+$/)?.[0]
  return digits ? `T${digits.padStart(2, '0')}` : value
}

export function Dashboard({ cafe }: { cafe: Cafe }) {
  const [days, setDays] = useState('7')
  const report = useRead<DashboardData>(`/owner/dashboard?days=${days}`)
  const health = useRead<{ demo: boolean }>('/health', 'public')
  const data = report.data
  const currency = cafe.currency
  const venueDate = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: cafe.timezone })
  const today = data?.revenueTrend.at(-1)
  const metrics = data ? [
    { label: 'Sales today', value: money(today?.revenue, currency), detail: 'Confirmed payments', icon: Wallet, color: 'green' },
    { label: 'Orders today', value: today?.orders ?? 0, detail: `${data.metrics.unpaidOrders} awaiting payment`, icon: ShoppingBag, color: 'amber' },
    { label: 'Occupied tables', value: `${data.metrics.activeTables} / ${data.tables.length}`, detail: `${data.tables.filter((table) => table.status === 'available').length} available to seat`, icon: LayoutGrid, color: '' },
    { label: 'Customers', value: data.metrics.customers, detail: 'Verified customer profiles', icon: UserRound, color: 'blue' },
  ] : []
  const totalStatus = (value: string) => data?.tables.filter((table) => table.status === value).length ?? 0
  return <>
    <header className="page-heading">
      <div><h1>Today at {cafe.name}</h1><p className="inline-actions"><CalendarDays size={15} /> {venueDate}</p></div>
      <div className="page-actions">
        <Button asChild variant="secondary"><Link to={`/menu?cafe=${encodeURIComponent(cafe.slug)}`}>View guest menu <ArrowUpRight size={15} /></Link></Button>
        <Button asChild><Link to="/owner/tables"><LayoutGrid size={16} /> Manage tables</Link></Button>
      </div>
    </header>
    {report.isError && !data && <div className="panel"><Empty title="The dashboard couldn’t load"><Button variant="secondary" onClick={report.refetch}>Try again</Button></Empty></div>}
    {report.isLoading && !data && <><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></>}
    {data && <>
      <div className="stats-grid">
        {metrics.map(({ label, value, detail, icon: Icon, color }) => <section className="metric" key={label}>
          <div className="metric-label"><span>{label}</span><span className={`metric-icon metric-${color}`}><Icon size={16} strokeWidth={1.8} /></span></div>
          <div className="metric-value">{value}</div>
          <div className="metric-caption">{detail}</div>
        </section>)}
      </div>
      <div className="dashboard-grid">
        <section className="panel chart-panel" aria-label="Sales overview">
          <div className="panel-heading"><div><h2>Sales overview</h2><p>Daily takings from confirmed payments</p></div><Select value={days} options={periods} onValueChange={setDays} ariaLabel="Sales period" /></div>
          {data.revenueTrend.length ? <div className="chart-box" role="img" aria-label={`Sales over the last ${days} days. ${money(data.revenueTrend.reduce((total, point) => total + Number(point.revenue), 0), currency)} total`}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={data.revenueTrend} margin={{ top: 12, right: 8, left: 2, bottom: 0 }}>
                <defs><linearGradient id="sales-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--color-caramel)" stopOpacity={.24} /><stop offset="100%" stopColor="var(--color-caramel)" stopOpacity={.035} /></linearGradient></defs>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="4 4" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(value: string) => dateLabel(value)} tick={{ fill: 'var(--color-muted)', fontSize: 11 }} minTickGap={16} tickMargin={9} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(value: number) => value >= 100000 ? `${money(value / 1000, currency)}k` : money(value, currency)} tickCount={5} tick={{ fill: 'var(--color-muted)', fontSize: 11 }} width={59} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ stroke: 'var(--color-border)' }} content={({ active, payload, label }) => active && payload?.length ? <div className="chart-tooltip"><span>{dateLabel(String(label))}</span><strong>{money(Number(payload[0].value), currency)}</strong></div> : null} />
                <Area type="monotone" dataKey="revenue" stroke="var(--color-caramel)" strokeWidth={2.25} fill="url(#sales-fill)" activeDot={{ r: 5, stroke: 'var(--color-surface)', fill: 'var(--color-caramel)' }} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div> : <Empty title="No sales in this period" />}
        </section>
        <section className="floor-panel" aria-label="Live floor">
          <div className="floor-heading"><div><h2>Live floor</h2><p>{data.metrics.activeTables} of {data.tables.length} tables seated</p></div><Button asChild variant="ghost" size="sm"><Link to="/owner/tables">View floor <ArrowUpRight size={14} /></Link></Button></div>
          <div className="floor-grid">
            {data.tables.slice(0, 12).map((table) => <Link aria-label={`${table.name}, ${table.billRequestedAt ? 'bill requested' : statusText(table.status)}`} key={table.id} to={`/owner/tables?table=${encodeURIComponent(table.id)}`} className={`floor-table floor-table-${table.billRequestedAt ? 'bill' : table.status}`}>
              {table.billRequestedAt ? <Receipt size={15} /> : <Armchair size={15} strokeWidth={1.7} />}
              <strong>{shortTable(table)}</strong><small>{table.billRequestedAt ? 'Bill due' : statusText(table.status)}</small>
            </Link>)}
          </div>
          <div className="floor-legend"><span><Armchair size={13} /> {totalStatus('available')} available</span><span><Armchair size={13} /> {totalStatus('occupied')} occupied</span><span><Armchair size={13} /> {totalStatus('cleaning')} cleaning</span></div>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h2>Recent orders</h2><p>Latest tickets across the café</p></div><Button asChild variant="ghost" size="sm"><Link to="/owner/orders">All orders <ArrowUpRight size={14} /></Link></Button></div>
          {data.orders.length ? <div className="table-wrap"><table className="data-table">
            <thead><tr><th>Order</th><th>Table / source</th><th>Status</th><th>Total</th></tr></thead>
            <tbody>{data.orders.slice(0, 5).map((order) => <tr key={order.id}>
              <td><Link to={`/owner/orders?order=${encodeURIComponent(order.id)}`}><strong>{orderNumber(order.number)}</strong><small>{timeLabel(order.createdAt, cafe.timezone)}</small></Link></td>
              <td>{order.tableName || statusText(order.source)}</td><td><Status value={order.status} /></td><td className="money-cell">{money(order.total, currency)}</td>
            </tr>)}</tbody>
          </table></div> : <Empty title="No tickets yet" />}
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h2>Most ordered</h2><p>Top menu items by quantity</p></div><Button asChild variant="ghost" size="sm"><Link to="/owner/reports">Reports <ArrowUpRight size={14} /></Link></Button></div>
          {data.topItems.length ? <ol className="bestsellers">{data.topItems.slice(0, 5).map((item) => {
            const sample = health.data?.demo && sampleImages.find(([pattern]) => pattern.test(item.name))?.[1]
            const source = item.imageUrl || (sample ? `/menu/${sample}.webp` : undefined)
            return <li key={item.name}>{source ? <img className="photo-mini" src={source} alt="" loading="lazy" /> : <span className="photo-mini best-fallback"><Coffee size={18} /></span>}<span><strong>{item.name}</strong><small>{item.quantity} sold</small></span><span>{money(item.revenue, currency)}</span></li>
          })}</ol> : <Empty title="No sales to rank yet" />}
        </section>
      </div>
    </>}
  </>
}

import { useState } from 'react'
import { Download } from 'lucide-react'
import { type Cafe, type DashboardData, dateLabel } from '../../../shared/models'
import { useRead, money } from '../../../shared/api/client'
import { Select, Button, Empty, statusText } from '../../../shared/ui'
import { downloadCsv } from '../records/RecordCollection'
import { DataState } from '../OwnerControls'

export function Reports({ cafe }: { cafe: Cafe }) {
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

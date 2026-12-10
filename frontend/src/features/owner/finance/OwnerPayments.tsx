import { useState, type FormEvent } from 'react'
import { type StaffSession, dateLabel } from '../../../shared/models'
import { useRead, useAction, errorText, money } from '../../../shared/api/client'
import { Spinner, Empty, Button, statusText, Dialog, Status, Field } from '../../../shared/ui'

type Payment = { id: string; amount: number; method: string; status: string; number?: string; createdAt: string; refunded: number; pendingRefunds: number }
type Refund = { id: string; amount: number; reason: string; status: string }

export function OwnerPayments({ session }: { session: StaffSession }) {
  const payments = useRead<Payment[]>('/owner/payments?limit=100')
  const [id,setId] = useState('')
  const [key,setKey] = useState('')
  const [error,setError] = useState('')
  const [confirmed,setConfirmed] = useState(false)
  const [act, { isLoading }] = useAction()
  const payment = payments.data?.find((row) => row.id === id)
  const path = payment ? `/owner/payments/${payment.id}/refunds` : null
  const refunds = useRead<Refund[]>(path)
  const currency = session.cafe.currency
  const available = payment ? Number(payment.amount) - Number(payment.refunded) - Number(payment.pendingRefunds) : 0
  const online = payment && ['razorpay','cashfree'].includes(payment.method)
  const canRefund = ['owner','manager'].includes(session.user.role)
  function open(next: string) {
    setId(next)
    setKey(crypto.randomUUID())
    setError('')
    setConfirmed(false)
  }
  async function refund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!path) return
    const element = event.currentTarget
    const form = new FormData(element)
    setError('')
    try {
      await act({ path, body: { amount: Math.round(Number(form.get('amount')) * 100), reason: String(form.get('reason')), idempotencyKey: key } })
      element.reset()
      setConfirmed(false)
      setKey(crypto.randomUUID())
    } catch (failure) { setError(errorText(failure)); void refunds.refetch(); void payments.refetch() }
  }
  async function refresh(refundId: string) {
    setError('')
    try { await act({ path: `${path}/${refundId}/reconcile` }) }
    catch (failure) { setError(errorText(failure)) }
  }
  return <>
    {payments.isLoading ? <Spinner /> : payments.isError ? <Empty title="Payments are unavailable"><Button onClick={() => void payments.refetch()}>Try again</Button></Empty>
      : <div className="panel table-wrap"><table className="data-table"><thead><tr><th>Receipt</th><th>Method</th><th>Received</th><th>Refunded</th><th></th></tr></thead>
        <tbody>{payments.data?.map((row) => <tr key={row.id}><td><strong>{row.number ?? 'Counter payment'}</strong><small>{dateLabel(row.createdAt)}</small></td>
          <td>{statusText(row.method)}</td><td className="money-cell">{money(row.amount,currency)}</td><td className="money-cell">{money(row.refunded,currency)}</td>
          <td><Button variant="secondary" size="sm" onClick={() => open(row.id)}>View payment</Button></td></tr>)}</tbody>
      </table>{!payments.data?.length && <Empty title="No payments yet" />}</div>}
    <Dialog open={Boolean(payment)} onOpenChange={(value) => { if (!value) setId('') }} title={payment?.number ?? 'Payment'}>
      {payment && <div className="form-stack">
        <div className="summary-row"><span>Original payment</span><strong>{money(payment.amount,currency)}</strong></div>
        <div className="summary-row"><span>Available to refund</span><strong>{money(available,currency)}</strong></div>
        {refunds.data?.map((entry) => <div className="summary-row" key={entry.id}>
          <span>{entry.reason}<small className="muted"> {money(entry.amount,currency)}</small></span><Status value={entry.status} />
          {entry.status === 'pending' && canRefund && <Button variant="secondary" size="sm" disabled={isLoading} onClick={() => void refresh(entry.id)}>Check status</Button>}
        </div>)}
        {canRefund && payment.status === 'completed' && available > 0 && <form className="form-stack" onSubmit={refund}>
          <Field label="Refund amount"><input name="amount" type="number" min=".01" max={available / 100} step=".01" required /></Field>
          <Field label="Refund reason"><input name="reason" minLength={3} maxLength={120} required /></Field>
          <label className="check-line"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} required />
            {online ? 'I authorize this refund to the original payment method.' : 'I have returned the funds to the guest.'}</label>
          <Button type="submit" variant="destructive" disabled={!confirmed || isLoading}>{online ? 'Request refund' : 'Record refund'}</Button>
        </form>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>}
    </Dialog>
  </>
}

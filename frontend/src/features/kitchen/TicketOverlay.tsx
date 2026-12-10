import { useState, type FormEvent } from 'react'
import { Printer } from 'lucide-react'
import type { Overlay, Change } from './model'
import { orderNumber, timeLabel } from '../../shared/models'
import { Dialog, statusText, Button } from '../../shared/ui'
import { TicketItem } from './KitchenTicket'

export function TicketOverlay({ overlay, busy, error, timezone, onClose, onChange }: {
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

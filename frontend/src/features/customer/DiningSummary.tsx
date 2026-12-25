import { Check, ChevronRight, ReceiptText, ArrowDownToLine, BellRing } from 'lucide-react'
import type { RefObject } from 'react'
import type { CheckoutContext, OrderLine, Order, Dining, ServiceType } from './types'
import { orderNumber } from '../../shared/models'
import { Status, Button } from '../../shared/ui'
import { money } from '../../shared/api/client'
import { GuestCheckout } from './OnlineCheckout'

const orderSteps = [
  { status: 'placed', label: 'Order placed' },
  { status: 'accepted', label: 'Accepted' },
  { status: 'preparing', label: 'Preparing' },
  { status: 'ready', label: 'Ready to serve' },
  { status: 'served', label: 'Served' },
]

const closedStatuses = new Set(['cancelled', 'canceled', 'rejected'])

function displayTime(timestamp: string) {
  const date = new Date(timestamp)
  return Number.isNaN(date.valueOf()) ? '' : new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
}

function lineOptions(options?: OrderLine['customizations']) {
  if (typeof options === 'string') return options
  if (Array.isArray(options)) return options.filter(value => typeof value === 'string').join(', ')
  if (!options) return ''
  function optionName(option: unknown) {
    return option && typeof option === 'object' && 'name' in option && typeof option.name === 'string' ? option.name : ''
  }
  const addons = Array.isArray(options.addons) ? options.addons.map(optionName) : []
  return [optionName(options.variant), ...addons, options.complimentary && 'Complimentary'].filter(Boolean).join(', ')
}

function matchStage(status: string) {
  if (['new', 'pending', 'confirmed', 'submitted'].includes(status)) return 0
  if (status === 'completed') return orderSteps.length - 1
  const index = orderSteps.findIndex(step => step.status === status)
  return Math.max(0, index)
}

function OrderTimeline({ order, currency }: { order: Order; currency: string }) {
  const active = matchStage(order.status)
  return (
    <article className="customer-track-panel">
      <div className="customer-track-row">
        <div>
          <strong>Order {orderNumber(order.number)}</strong>
          <p className="customer-micro">{displayTime(order.createdAt)}</p>
        </div>
        <Status value={order.status} />
      </div>
      {order.rejectionReason && <p className="customer-warning">{order.rejectionReason}</p>}
      {order.estimateMinutes && active < orderSteps.length - 2 && !closedStatuses.has(order.status) && <p className="customer-micro">About {order.estimateMinutes} min to prepare</p>}
      {!closedStatuses.has(order.status) && <ol className="customer-timeline" aria-label="Order progress">
        {orderSteps.map((step, index) => (
          <li key={step.status} aria-current={index === active ? 'step' : undefined}>
            {index < active ? <Check size={13} aria-hidden="true" /> : index > 0 && <ChevronRight size={13} aria-hidden="true" />}
            {step.label}
          </li>
        ))}
      </ol>}
      <ul className="customer-items">
        {order.items.map(item => {
          const detail = [lineOptions(item.customizations), item.notes].filter(Boolean).join(', ')
          return (
            <li className="customer-track-row" key={item.id}>
              <div>
                <strong>{item.name}</strong>
                {detail && <p className="customer-micro">{detail}</p>}
              </div>
              <span className="customer-micro">×{item.quantity}</span>
            </li>
          )
        })}
      </ul>
      <div className="customer-total customer-order-total"><span>Total</span><strong>{money(order.total, currency)}</strong></div>
    </article>
  )
}

export function DiningSummary({ dining, currency, fallbackServices, busy, statusMessage, onRequest, onBill, onReceipt, onFeedback, canGiveFeedback, sectionRef, context }: {
  dining: Dining
  currency: string
  fallbackServices: ServiceType[]
  busy: boolean
  statusMessage: string
  onRequest: (typeId: string) => void
  onBill: () => void
  onReceipt: () => void
  onFeedback: () => void
  canGiveFeedback: boolean
  sectionRef: RefObject<HTMLElement | null>
  context: CheckoutContext
}) {
  const active = !dining.session?.closedAt && dining.session?.status !== 'closed'
  const total = typeof dining.bill === 'number' ? dining.bill : dining.bill?.total
  const bill = typeof dining.bill === 'object' ? dining.bill : null
  const paid = bill?.status === 'paid'
  const remote = 'channel' in context
  const handoff = dining.fulfillment
  const billRequested = Boolean(dining.session?.billRequestedAt)
  const services = (dining.serviceTypes || fallbackServices).filter(service => service.active !== false)
  const foundRequest = (id: string) => dining.requests.some(request =>
    (request.typeId === id || request.serviceTypeId === id) && !['completed', 'cancelled', 'canceled', 'declined'].includes(request.status)
  )
  return (
    <section className="customer-tracking" ref={sectionRef} aria-labelledby="customer-orders-heading">
      <header className="customer-tracking-title">
        <h2 id="customer-orders-heading">Your orders</h2>
        {dining.customer?.name && <span className="customer-micro">{dining.customer.name}</span>}
      </header>
      <div className="customer-tracking-grid">
        <div className="customer-rows">
          {dining.orders.map(order => <OrderTimeline key={order.id} order={order} currency={currency} />)}
        </div>
        <div className="customer-rows">
          <aside className="customer-track-panel">
            <h3 className="customer-track-panel-title"><ReceiptText size={18} /> {remote ? 'Order total' : 'Table bill'}</h3>
            {bill?.subtotal !== undefined && <div className="customer-total"><span>Subtotal</span><strong>{money(bill.subtotal, currency)}</strong></div>}
            {Boolean(bill?.tax) && <div className="customer-total"><span>Tax</span><strong>{money(bill?.tax, currency)}</strong></div>}
            {Boolean(bill?.discount) && <div className="customer-total"><span>Discount</span><strong>−{money(bill?.discount, currency)}</strong></div>}
            <div className="customer-total customer-tab-total"><span>Total</span><strong>{money(total, currency)}</strong></div>
            {!paid && typeof bill?.due === 'number' && bill.due !== total && <div className="customer-total"><span>Amount due</span><strong>{money(bill.due, currency)}</strong></div>}
            {bill?.status && <Status value={bill.status} />}
            {active && !paid && !remote && <div className="customer-panel-action">
              <Button variant="secondary" disabled={busy || billRequested} onClick={onBill}>{billRequested ? 'Bill requested' : 'Request bill'}</Button>
            </div>}
            {active && <GuestCheckout context={context} ready={!paid && Boolean(bill?.due) &&
              dining.orders.every((order) => ['served','completed','rejected','cancelled'].includes(order.status))} />}
            {paid && <div className="customer-panel-action">
              <Button variant="secondary" onClick={onReceipt} disabled={busy}><ArrowDownToLine size={16} /> Download receipt</Button>
              {canGiveFeedback && <Button variant="ghost" onClick={onFeedback} disabled={busy}>Leave feedback</Button>}
            </div>}
          </aside>
          {remote && handoff && <aside className="customer-track-panel customer-rows">
            <h3 className="customer-track-panel-title">{context.channel === 'delivery' ? 'Delivery' : 'Pickup'}</h3>
            <Status value={handoff.status === 'queued' && dining.orders.some((order) => order.status === 'ready') ? 'ready' : handoff.status} />
            {handoff.customerAddress && <p>{handoff.customerAddress}, {handoff.postalCode}</p>}
            {handoff.pickupAt && <p>Scheduled pickup at {new Date(handoff.pickupAt).toLocaleString()}</p>}
            {handoff.statusReason && <p role="status">{handoff.statusReason}</p>}
            {!paid && <p className="customer-micro">{context.channel === 'delivery' ? 'You can pay your driver at handoff.' : 'You can pay at the pickup counter.'}</p>}
          </aside>}
          {active && !remote && <aside className="customer-track-panel">
            <h3 className="customer-track-panel-title"><BellRing size={18} /> Table assistance</h3>
            {dining.orders.some(order => order.status === 'served') && <p className="customer-micro">Enjoy your meal! Need anything else?</p>}
            {services.length > 0 && <ul className="customer-services">
              {services.map(service => <li key={service.id}>
                <Button variant="secondary" size="sm" onClick={() => onRequest(service.id)} disabled={busy || foundRequest(service.id)}>{service.name || service.label || 'Request help'}</Button>
              </li>)}
            </ul>}
            {dining.requests.length > 0 && <ul className="customer-items">
              {dining.requests.map(request => <li className="customer-track-row" key={request.id}>
                <span>{request.name || request.typeName || services.find(service => service.id === (request.typeId || request.serviceTypeId))?.name || request.type || 'Service request'}</span>
                <Status value={request.status} />
              </li>)}
            </ul>}
          </aside>}
          <div role="status" aria-live="polite">{statusMessage && <p className="customer-warning">{statusMessage}</p>}</div>
        </div>
      </div>
    </section>
  )
}

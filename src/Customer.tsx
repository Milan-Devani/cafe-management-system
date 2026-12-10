import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { z } from 'zod'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { OTPInput, REGEXP_ONLY_DIGITS } from 'input-otp'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowDownToLine, ArrowRight, BellRing, Check, ChefHat, ChevronRight, Clock3, Coffee, Minus,
  Plus, ReceiptText, ShoppingBag, Utensils, WifiOff,
} from 'lucide-react'
import { apiBase, errorText, money, useAction, useCustomerToken, useLive, useRead, useSetCustomerToken } from './client'
import { GuestCheckout, type CheckoutContext } from './OnlineCheckout'
import { Button, Dialog, Empty, Search, Select, Spinner, Status, statusText } from './ui'
import { orderNumber } from './models'
import './customer.css'

type MenuItem = {
  id: string
  categoryId: string
  name: string
  description: string
  price: number
  imageUrl?: string | null
  dietary?: string | string[] | null
  allergens?: string | string[] | null
  prepMinutes?: number | null
  featured?: boolean
  available: boolean
  variants: MenuOption[]
  addons: MenuOption[]
}
type MenuOption = { id: string; name: string; price: number }
type Cafe = {
  id: string
  slug: string
  name: string
  currency?: string
  description?: string | null
  logoUrl?: string | null
  heroUrl?: string | null
  welcomeMessage?: string | null
  emailRequired?: boolean
  taxBps?: number
  settings?: { emailRequired?: boolean; welcomeMessage?: string; address?: string; loyaltyEnabled?: boolean; pointValue?: number; takeawayEnabled?: boolean; deliveryEnabled?: boolean }
}
type Table = { id: string; name?: string; label?: string; number?: string | number }
type Session = { id: string; status?: string; closedAt?: string | null; billRequestedAt?: string | null }
type ServiceType = { id: string; name?: string; label?: string; active?: boolean }
type Menu = {
  cafe: Cafe
  table: Table | null
  session: Session | null
  categories: { id: string; name: string }[]
  items: MenuItem[]
  serviceTypes: ServiceType[]
  demo: boolean
}
type CartLine = { itemId: string; quantity: number; variantId?: string; addonIds: string[]; notes?: string; rewardId?: string }
type OrderLine = { id: string; name: string; quantity: number; notes?: string; customizations?: string[] | string | Record<string, unknown> }
type Order = { id: string; number: string | number; status: string; total: number; items: OrderLine[]; createdAt: string; rejectionReason?: string; estimateMinutes?: number }
type ServiceRequest = { id: string; typeId?: string; serviceTypeId?: string; name?: string; typeName?: string; type?: string; status: string }
type CustomerProfile = { id?: string; name?: string; email?: string | null; phone?: string; points?: number; visits?: number; marketingConsent?: boolean }
type CustomerBill = { total?: number; subtotal?: number; tax?: number; discount?: number; due?: number; status?: string }
type Reward = { id: string; name: string; menuItemId: string; itemName: string }
type Loyalty = {
  points: number
  visits: number
  ledger: { id: string; points: number; reason: string; createdAt: string }[]
}
type Dining = {
  orders: Order[]
  requests: ServiceRequest[]
  table?: Table | null
  session?: Session | null
  customer?: CustomerProfile
  bill?: CustomerBill | number | null
  serviceTypes?: ServiceType[]
  fulfillment?: { status: string; customerAddress?: string; postalCode?: string; pickupAt?: string; statusReason?: string }
}
type OtpChallenge = { challengeId: string; expiresIn: number; resendIn: number; demo: boolean; digits: number }
type OtpVerification = { token: string; customer: CustomerProfile; returning: boolean }
type Identity = z.infer<typeof identitySchema>
type OrderPayload = CheckoutContext & { items: CartLine[]; notes?: string; idempotencyKey: string; redeemPoints?: number;
  fulfillment?: { address?: string; postalCode?: string; pickupAt?: string } }
type Cart = { lines: CartLine[]; notes: string; redeemPoints?: number; attempt?: OrderPayload; address?: string; postalCode?: string; pickupAt?: string }
type Write = ReturnType<typeof useAction>[0]

const identitySchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(100),
  country: z.string(),
  phone: z.string().trim().regex(/^[0-9\s()-]{7,18}$/, 'Enter a valid mobile number.'),
  email: z.union([z.literal(''), z.email('Enter a valid email address.')]),
  marketingConsent: z.boolean(),
})

const profileSchema = identitySchema.pick({ name: true, email: true, marketingConsent: true })

const countryOptions = [
  { value: '+91', label: 'India +91' },
  { value: '+44', label: 'UK +44' },
  { value: '+1', label: 'US & Canada +1' },
  { value: '+49', label: 'Germany +49' },
  { value: '+61', label: 'Australia +61' },
  { value: '+971', label: 'UAE +971' },
]

const orderSteps = [
  { status: 'placed', label: 'Order placed' },
  { status: 'accepted', label: 'Accepted' },
  { status: 'preparing', label: 'Preparing' },
  { status: 'ready', label: 'Ready to serve' },
  { status: 'served', label: 'Served' },
]

const closedStatuses = new Set(['cancelled', 'canceled', 'rejected'])
const emptyCart: Cart = { lines: [], notes: '' }

function cartKey(qr: string | undefined, menu: Menu) {
  return ['cafe-cart', menu.cafe.id, qr || 'preview', menu.session?.id || 'browse'].join(':')
}

function loadCart(key: string): Cart {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || 'null') as Cart | null
    return stored && Array.isArray(stored.lines) ? stored : emptyCart
  } catch {
    return emptyCart
  }
}

function persistCart(key: string, cart: Cart) {
  try {
    localStorage.setItem(key, JSON.stringify(cart))
  } catch {
    // Checkout can still run when the browser blocks local storage.
  }
}

function tableName(table?: Table | null) {
  if (!table) return ''
  return table.name || table.label || (table.number == null ? '' : `Table ${table.number}`)
}

function getOptionDetails(item: MenuItem, line: CartLine) {
  const variant = item.variants.find(({ id }) => id === line.variantId)
  const addons = item.addons.filter(({ id }) => line.addonIds.includes(id))
  return {
    unit: line.rewardId ? 0 : item.price + (variant?.price || 0) + addons.reduce((sum, addon) => sum + addon.price, 0),
    text: [line.rewardId && 'Complimentary', variant?.name, ...addons.map(addon => addon.name), line.notes].filter(Boolean).join(', '),
  }
}

function joinLabels(value: MenuItem['dietary']) {
  return Array.isArray(value) ? value.filter(Boolean).join(', ') : value || ''
}

function normalizeNumber(country: string, rawPhone: string) {
  const digits = rawPhone.replace(/\D/g, '')
  return country + (country === '+91' ? digits : digits.replace(/^0+/, ''))
}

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

function Quantity({ quantity, onChange, max = 20 }: { quantity: number; onChange: (quantity: number) => void; max?: number }) {
  return (
    <div className="customer-quantity">
      <Button type="button" variant="secondary" size="icon" aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => onChange(quantity - 1)}>
        <Minus size={15} />
      </Button>
      <output aria-live="polite">{quantity}</output>
      <Button type="button" variant="secondary" size="icon" aria-label="Increase quantity" disabled={quantity >= max} onClick={() => onChange(quantity + 1)}>
        <Plus size={15} />
      </Button>
    </div>
  )
}

function ItemDialog({ item, initial, currency, onClose, onSave }: {
  item: MenuItem
  initial?: CartLine
  currency: string
  onClose: () => void
  onSave: (line: CartLine) => void
}) {
  const [selection, setSelection] = useState<CartLine>(initial || {
    itemId: item.id, quantity: 1, variantId: item.variants[0]?.id, addonIds: [], notes: '',
  })
  const id = useId()
  const details = getOptionDetails(item, selection)
  const allergens = joinLabels(item.allergens)
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }} title={item.name} description={item.description || undefined} className="customer-overlay">
      <form className="customer-form" onSubmit={event => { event.preventDefault(); onSave(selection) }}>
        {item.imageUrl && <img src={item.imageUrl} alt="" className="customer-dialog-photo" />}
        {allergens && <p className="customer-warning">Allergens: {allergens}</p>}
        {item.variants.length > 0 && (
          <div className="customer-field">
            <span id={id + '-option'}>Choose an option</span>
            <Select
              value={selection.variantId || ''}
              onValueChange={variantId => setSelection(current => ({ ...current, variantId }))}
              options={item.variants.map(variant => ({ value: variant.id, label: variant.price ? `${variant.name} (+${money(variant.price, currency)})` : variant.name }))}
              ariaLabel="Choose an option"
            />
          </div>
        )}
        {item.addons.length > 0 && (
          <fieldset className="customer-field">
            <legend>Extras</legend>
            {item.addons.map(addon => (
              <label className="customer-choice" key={addon.id}>
                <input
                  type="checkbox"
                  checked={selection.addonIds.includes(addon.id)}
                  onChange={event => {
                    const checked = event.target.checked
                    setSelection(current => ({
                      ...current,
                      addonIds: checked ? [...current.addonIds, addon.id] : current.addonIds.filter(value => value !== addon.id),
                    }))
                  }}
                />
                <span>{addon.name}</span>
                {addon.price > 0 && <small>+{money(addon.price, currency)}</small>}
              </label>
            ))}
          </fieldset>
        )}
        <label className="customer-field">
          Special instructions
          <textarea className="customer-input" rows={2} maxLength={250} value={selection.notes || ''} onChange={event => setSelection(current => ({ ...current, notes: event.target.value }))} placeholder="For example, leave out the onions" />
        </label>
        <div className="customer-customer-actions">
          <Quantity quantity={selection.quantity} onChange={quantity => setSelection(current => ({ ...current, quantity }))} />
          <Button type="submit">{initial ? 'Save changes' : 'Add to order'}<span>{money(details.unit * selection.quantity, currency)}</span></Button>
        </div>
      </form>
    </Dialog>
  )
}

function Identification({ context, requiredEmail, busy, write, onVerified, onBack }: {
  context: CheckoutContext
  requiredEmail: boolean
  busy: boolean
  write: Write
  onVerified: (verified: OtpVerification) => Promise<void>
  onBack: () => void
}) {
  const { register, control, handleSubmit, setError, clearErrors, formState: { errors } } = useForm<Identity>({
    resolver: zodResolver(identitySchema),
    defaultValues: { name: '', country: '+91', phone: '', email: '', marketingConsent: false },
  })
  const [sent, setSent] = useState<{ identity: Identity; challenge: OtpChallenge; canResendAt: number } | null>(null)
  const [code, setCode] = useState('')
  const [now, setNow] = useState(Date.now)
  const [otpError, setOtpError] = useState('')
  const nameId = useId()
  const phoneId = useId()
  const emailId = useId()
  const remaining = sent ? Math.max(0, Math.ceil((sent.canResendAt - now) / 1000)) : 0

  useEffect(() => {
    if (!remaining) return
    const timeout = window.setTimeout(() => setNow(Date.now()), 300)
    return () => clearTimeout(timeout)
  }, [now, remaining])

  async function sendOtp(identity: Identity) {
    const phone = normalizeNumber(identity.country, identity.phone)
    if ((!/^\+[1-9]\d{7,14}$/.test(phone)) || (identity.country === '+91' && phone.length !== 13)) {
      setError('phone', { message: 'Enter a valid mobile number for your country.' })
      return
    }
    if (requiredEmail && !identity.email) {
      setError('email', { message: 'Enter your email address.' })
      return
    }
    setOtpError('')
    clearErrors('root')
    try {
      const next = await write<OtpChallenge>({
        path: '/auth/otp/request',
        audience: 'public',
        body: { ...context, name: identity.name, phone, email: identity.email || undefined, marketingConsent: identity.marketingConsent },
      })
      const timestamp = Date.now()
      setCode('')
      setNow(timestamp)
      setSent({ identity, challenge: next, canResendAt: timestamp + next.resendIn * 1000 })
    } catch (error) {
      if (sent) setOtpError(errorText(error))
      else setError('root', { message: errorText(error) })
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault()
    if (!sent || code.length !== sent.challenge.digits || busy) return
    setOtpError('')
    try {
      const verified = await write<OtpVerification>({
        path: '/auth/otp/verify', audience: 'public', body: { challengeId: sent.challenge.challengeId, code },
      })
      await onVerified(verified)
    } catch (error) {
      setOtpError(errorText(error))
      setCode('')
    }
  }

  if (sent) {
    return (
      <form className="customer-form" onSubmit={verify}>
        <p>Enter the verification code for <strong>{normalizeNumber(sent.identity.country, sent.identity.phone)}</strong>.</p>
        {sent.challenge.demo && <p className="customer-warning">Demo verification is active. Use code <strong>0000</strong>.</p>}
        <OTPInput
          aria-label={`${sent.challenge.digits}-digit verification code`}
          autoFocus
          autoComplete="one-time-code"
          maxLength={sent.challenge.digits}
          inputMode="numeric"
          pattern={REGEXP_ONLY_DIGITS}
          value={code}
          aria-invalid={Boolean(otpError)}
          onChange={setCode}
          containerClassName="customer-otp"
          render={({ slots }) => slots.map((slot, index) => <span key={index} className="customer-otp-slot" data-active={slot.isActive}>{slot.char || (slot.hasFakeCaret ? '|' : '')}</span>)}
        />
        {otpError && <p className="customer-warning" role="alert">{otpError}</p>}
        <Button type="submit" disabled={busy || code.length !== sent.challenge.digits}>
          {busy ? 'Verifying…' : 'Verify & continue'}
        </Button>
        <div className="customer-customer-actions">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { setSent(null); setOtpError('') }}>Change mobile number</Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy || remaining > 0} onClick={() => { void sendOtp(sent.identity) }}>
            {remaining ? `Resend in ${remaining}s` : 'Resend code'}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <form className="customer-form" onSubmit={handleSubmit(sendOtp)} noValidate>
      <div className="customer-field">
        <label htmlFor={nameId}>Full name</label>
        <input id={nameId} className="customer-input" autoComplete="name" maxLength={100} aria-invalid={!!errors.name} aria-describedby={errors.name ? nameId + '-error' : undefined} {...register('name')} />
        {errors.name && <small id={nameId + '-error'} role="alert">{errors.name.message}</small>}
      </div>
      <div className="customer-field">
        <label htmlFor={phoneId}>Mobile number</label>
        <div className="customer-phone">
          <Controller name="country" control={control} render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange} options={countryOptions} ariaLabel="Mobile country code" />
          )} />
          <input id={phoneId} className="customer-input" type="tel" autoComplete="tel-national" maxLength={18} aria-invalid={!!errors.phone} aria-describedby={errors.phone ? phoneId + '-error' : undefined} {...register('phone')} />
        </div>
        {errors.phone && <small id={phoneId + '-error'} role="alert">{errors.phone.message}</small>}
      </div>
      <div className="customer-field">
        <label htmlFor={emailId}>{requiredEmail ? 'Email address' : 'Email address (optional)'}</label>
        <input id={emailId} className="customer-input" type="email" autoComplete="email" maxLength={254} aria-invalid={!!errors.email} aria-describedby={errors.email ? emailId + '-error' : undefined} {...register('email')} />
        {errors.email && <small id={emailId + '-error'} role="alert">{errors.email.message}</small>}
      </div>
      <label className="customer-choice">
        <input type="checkbox" {...register('marketingConsent')} />
        <span>Send me offers and rewards on WhatsApp.</span>
      </label>
      <p className="customer-micro">We use your number to verify your order and keep your visit history.</p>
      {errors.root && <p className="customer-warning" role="alert">{errors.root.message}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send verification code'}</Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onBack}>Back to order</Button>
    </form>
  )
}

function Product({ item, currency, onSelect }: { item: MenuItem; currency: string; onSelect: () => void }) {
  const dietary = joinLabels(item.dietary)
  return (
    <article className="customer-product">
      {item.imageUrl ? <img className="customer-product-image" src={item.imageUrl} alt="" loading="lazy" decoding="async" />
        : <div className="customer-product-image" aria-hidden="true"><Utensils size={24} /></div>}
      <div className="customer-product-content">
        <h3>{item.name}</h3>
        <p>{item.description}</p>
        {(dietary || item.prepMinutes) && (
          <div className="customer-product-meta">
            {dietary && <span>{dietary}</span>}
            {Boolean(item.prepMinutes) && <span><Clock3 size={13} /> {item.prepMinutes} min</span>}
          </div>
        )}
        <div className="customer-product-footer">
          <strong>{money(item.price, currency)}</strong>
          <Button type="button" size="sm" variant="secondary" disabled={!item.available} onClick={onSelect} aria-label={item.available ? `Add ${item.name}` : `${item.name} is sold out`}>
            {item.available ? <><Plus size={15} /> Add</> : 'Sold out'}
          </Button>
        </div>
      </div>
    </article>
  )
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

function Feedback({ busy, note, onClose, onSubmit }: {
  busy: boolean
  note: string
  onClose: () => void
  onSubmit: (rating: number, comment: string) => Promise<void>
}) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const ratingId = useId()
  function send(event: FormEvent) {
    event.preventDefault()
    if (rating && !busy) void onSubmit(rating, comment.trim())
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }} title="How was your visit?" className="customer-overlay">
      <form className="customer-form" onSubmit={send}>
        <fieldset className="customer-field">
          <legend>Rating</legend>
          <div className="customer-ratings">
            {[1, 2, 3, 4, 5].map(value => <label key={value} className="customer-rating">
              <input type="radio" name={ratingId} checked={value === rating} value={value} onChange={() => setRating(value)} aria-label={`${value} of 5`} />
              <span>{value}</span>
            </label>)}
          </div>
        </fieldset>
        <label className="customer-field">
          Comments (optional)
          <textarea className="customer-input" rows={4} maxLength={1000} value={comment} onChange={event => setComment(event.target.value)} />
        </label>
        {note && <p className="customer-warning" role="alert">{note}</p>}
        <Button type="submit" disabled={busy || !rating}>{busy ? 'Sending…' : 'Send feedback'}</Button>
      </form>
    </Dialog>
  )
}

function Profile({ customer, loyalty, busy, error, onClose, onSave }: {
  customer: CustomerProfile
  loyalty?: Loyalty
  busy: boolean
  error: string
  onClose: () => void
  onSave: (data: z.infer<typeof profileSchema>) => Promise<void>
}) {
  const { register, handleSubmit, formState: { errors } } = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: customer.name || '', email: customer.email || '', marketingConsent: Boolean(customer.marketingConsent) },
  })
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }} title="Your profile" className="customer-overlay">
    <form className="customer-form" noValidate onSubmit={handleSubmit(onSave)}>
      <label className="customer-field">Full name <input className="customer-input" autoComplete="name" aria-invalid={!!errors.name} {...register('name')} />
        {errors.name && <small role="alert">{errors.name.message}</small>}
      </label>
      <label className="customer-field">Email address <input className="customer-input" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} />
        {errors.email && <small role="alert">{errors.email.message}</small>}
      </label>
      <label className="customer-choice"><input type="checkbox" {...register('marketingConsent')} /><span>Send me offers and rewards on WhatsApp.</span></label>
      {loyalty && <div>
        <p><strong>{loyalty.points} loyalty points</strong> across {loyalty.visits} {loyalty.visits === 1 ? 'visit' : 'visits'}</p>
        {loyalty.ledger.length > 0 && <ul className="customer-items">{loyalty.ledger.slice(0, 8).map(entry => <li key={entry.id} className="customer-track-row">
          <span>{({ purchase: 'Earned on a visit', redemption: 'Redeemed', reversal: 'Restored' } as Record<string, string>)[entry.reason] || entry.reason}</span>
          <strong>{entry.points > 0 ? '+' : ''}{entry.points}</strong>
        </li>)}</ul>}
      </div>}
      {error && <p className="customer-warning" role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>Save profile</Button>
    </form>
  </Dialog>
}

function DiningSummary({ dining, currency, fallbackServices, busy, statusMessage, onRequest, onBill, onReceipt, onFeedback, canGiveFeedback, sectionRef, context }: {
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
    (request.typeId === id || request.serviceTypeId === id) && !['completed', 'cancelled', 'canceled'].includes(request.status)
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

function CustomerMenu({ menu, qr, channel, storageKey }: { menu: Menu; qr?: string; channel?: 'takeaway' | 'delivery'; storageKey: string }) {
  const [cart, setCart] = useState(() => loadCart(storageKey))
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const [itemDialog, setItemDialog] = useState<{ item: MenuItem; index?: number } | null>(null)
  const [stage, setStage] = useState<'closed' | 'cart' | 'identity'>('closed')
  const [notice, setNotice] = useState('')
  const [checkoutError, setCheckoutError] = useState('')
  const [latestCustomer, setLatestCustomer] = useState<OtpVerification | null>(null)
  const [showFeedback, setShowFeedback] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [submittedFeedback, setSubmittedFeedback] = useState(false)
  const [feedbackError, setFeedbackError] = useState('')
  const [offline, setOffline] = useState(!navigator.onLine)
  const [busy, setBusy] = useState(false)
  const [quotedPostal, setQuotedPostal] = useState('')
  const pendingOrder = useRef(false)
  const trackingRef = useRef<HTMLElement>(null)
  const token = useCustomerToken()
  const setToken = useSetCustomerToken()
  const reducedMotion = useReducedMotion()
  const [write, mutation] = useAction()
  const context: CheckoutContext | undefined = qr ? { qr } : channel ? { channel,cafe:menu.cafe.slug } : undefined
  const diningQuery = useRead<Dining>(token && context ? `/customer/orders?${new URLSearchParams(context)}` : null, 'customer')
  const quote = useRead<{fee:number;minimumOrder:number;name:string}>(quotedPostal
    ? `/public/delivery-quote?${new URLSearchParams({cafe:menu.cafe.slug,postalCode:quotedPostal})}` : null, 'public')
  const staleSession = Boolean(menu.session?.id && diningQuery.data?.session?.id && menu.session.id !== diningQuery.data.session.id)
  const dining = staleSession ? undefined : diningQuery.data
  const customer = dining?.customer || latestCustomer?.customer
  const { data: rewards } = useRead<Reward[]>(token && !staleSession && customer?.id ? '/customer/rewards' : null, 'customer')
  const { data: loyalty } = useRead<Loyalty>(showProfile && token && !staleSession ? '/customer/loyalty' : null, 'customer')
  const itemsById = useMemo(() => new Map(menu.items.map(item => [item.id, item])), [menu.items])
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const currentCategory = menu.categories.find(option => option.id === category)
  const visibleItems = menu.items.filter(item =>
    (!currentCategory || currentCategory.id === item.categoryId) &&
    (!normalizedQuery || [item.name, item.description, joinLabels(item.dietary), joinLabels(item.allergens)].some(text => text?.toLocaleLowerCase().includes(normalizedQuery)))
  ).sort((left, right) => Number(Boolean(right.featured)) - Number(Boolean(left.featured)))
  const currency = menu.cafe.currency || 'INR'
  const units = cart.lines.reduce((total, line) => total + line.quantity, 0)
  const subtotal = cart.lines.reduce((total, line) => {
    const item = itemsById.get(line.itemId)
    return item ? total + getOptionDetails(item, line).unit * line.quantity : total
  }, 0)
  const pointValue = menu.cafe.settings?.loyaltyEnabled === false ? 0 : menu.cafe.settings?.pointValue ?? 100
  const points = customer?.points
  const maximumPoints = pointValue > 0 ? Math.min(points || 0, Math.floor(subtotal / pointValue), 100000) : 0
  const redeemPoints = Math.min(cart.redeemPoints || 0, maximumPoints)
  const discount = redeemPoints * pointValue
  const postal = (cart.postalCode || '').toUpperCase().replace(/[\s-]/g,'')
  const deliveryQuote = quotedPostal === postal ? quote.data : undefined
  const fee = channel === 'delivery' ? deliveryQuote?.fee ?? 0 : 0
  const tax = Math.round((subtotal + fee - discount) * (menu.cafe.taxBps || 0) / 10000)
  const total = subtotal + fee - discount + tax
  const invalidCartLines = cart.lines.some(line => {
    const item = itemsById.get(line.itemId)
    return !item?.available || (line.rewardId && rewards && !rewards.some(reward => reward.id === line.rewardId)) ||
      (line.variantId && !item.variants.some(option => option.id === line.variantId)) ||
      line.addonIds.some(addonId => !item.addons.some(option => option.id === addonId))
  })
  const orders = dining?.orders.length || 0
  const billStatus = typeof dining?.bill === 'object' ? dining.bill?.status : undefined
  const remoteAvailable = channel === 'delivery' ? menu.cafe.settings?.deliveryEnabled === true : channel === 'takeaway' && menu.cafe.settings?.takeawayEnabled !== false
  const canOrder = Boolean(remoteAvailable ? !orders : qr && menu.session && !menu.session.closedAt && !['closed', 'cancelled'].includes(menu.session.status || '') && (!billStatus || billStatus === 'unpaid'))
  const invalidDelivery = channel === 'delivery' && (!deliveryQuote || (cart.address?.trim().length ?? 0) < 8 || subtotal < deliveryQuote.minimumOrder)
  const isWorking = busy || mutation.isLoading
  const isVerified = Boolean(token) && !diningQuery.isError && !staleSession
  const displayTable = channel ? channel === 'delivery' ? 'Delivery' : 'Pickup' : tableName(menu.table)
  const cafe = menu.cafe

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  function updateCart(next: Cart) {
    persistCart(storageKey, next)
    setCart(next)
  }

  function scrollToOrders() {
    const reveal = () => trackingRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
    if (trackingRef.current) reveal()
    else window.setTimeout(reveal, 140)
  }

  function saveItem(line: CartLine) {
    if (cart.attempt) return
    if (itemDialog?.index !== undefined) {
      updateCart({ ...cart, lines: cart.lines.map((entry, index) => index === itemDialog.index ? line : entry) })
    } else {
      updateCart({ ...cart, lines: [...cart.lines, line] })
    }
    setItemDialog(null)
  }

  async function placeOrder() {
    if (!context || !canOrder || pendingOrder.current || !cart.lines.length) return
    setCheckoutError('')
    pendingOrder.current = true
    setBusy(true)
    const attempt = cart.attempt || {
      ...context, items: cart.lines,
      notes: cart.notes.trim() || undefined,
      idempotencyKey: crypto.randomUUID(),
      redeemPoints: redeemPoints || undefined,
      fulfillment: channel ? { address: cart.address, postalCode: postal || undefined,
        pickupAt: cart.pickupAt ? new Date(cart.pickupAt).toISOString() : undefined } : undefined,
    }
    updateCart({ ...cart, attempt })
    try {
      const order = await write<Order>({ path: '/customer/orders', audience: 'customer', body: attempt })
      updateCart(emptyCart)
      setStage('closed')
      setNotice(`Order ${orderNumber(order.number)} was sent to the kitchen.`)
      scrollToOrders()
    } catch (error) {
      const cause = error instanceof Error ? error.cause : null
      const status = typeof cause === 'object' && cause && 'status' in cause ? cause.status : undefined
      if (typeof status === 'number' && status >= 400 && status < 500) {
        updateCart({ ...cart, attempt: undefined })
        if (status === 401 || status === 403) {
          setToken('')
          setStage('identity')
          return
        }
      }
      setCheckoutError(errorText(error))
      setStage('cart')
    } finally {
      pendingOrder.current = false
      setBusy(false)
    }
  }

  function startCheckout() {
    if (!canOrder || !cart.lines.length || ((invalidCartLines || invalidDelivery) && !cart.attempt) || offline || isWorking) return
    if (!isVerified) {
      setStage('identity')
      return
    }
    void placeOrder()
  }

  async function completeIdentity(verified: OtpVerification) {
    setLatestCustomer(verified)
    setToken(verified.token)
    if (verified.returning && !cart.attempt) {
      setStage('cart')
      return
    }
    await placeOrder()
  }

  async function updateProfile(data: z.infer<typeof profileSchema>) {
    setProfileError('')
    try {
      const profile = await write<CustomerProfile>({
        path: '/customer/profile', method: 'PATCH', audience: 'customer',
        body: { ...data, email: data.email || null },
      })
      setLatestCustomer({ token, customer: profile, returning: Boolean(profile.visits) })
      setShowProfile(false)
      setNotice('Your profile was saved.')
    } catch (error) {
      setProfileError(errorText(error))
    }
  }

  async function sendService(typeId?: string) {
    if (!qr || isWorking) return
    setNotice('')
    try {
      await write({ path: typeId ? '/customer/requests' : '/customer/bill', audience: 'customer', body: { qr, ...(typeId ? { typeId } : {}) } })
      setNotice(typeId ? 'Your waiter has been notified.' : 'We’ve let the team know you would like the bill.')
    } catch (error) {
      setNotice(errorText(error))
    }
  }

  async function downloadReceipt() {
    if (!context || !token || isWorking) return
    setBusy(true)
    try {
      const response = await fetch(`${apiBase}/customer/receipt`, { headers: { Authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error('Your receipt is unavailable right now. Please try again.')
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'cafe-receipt.pdf'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setNotice(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  async function sendFeedback(rating: number, comment: string) {
    if (!context || isWorking) return
    setFeedbackError('')
    try {
      await write({ path: '/customer/feedback', audience: 'customer', body: { rating, comment } })
      setSubmittedFeedback(true)
      setShowFeedback(false)
      setNotice('Thanks for telling us about your visit.')
    } catch (error) {
      setFeedbackError(errorText(error))
    }
  }

  function openCart() {
    setCheckoutError('')
    setStage('cart')
  }

  return (
    <main className="customer">
      <header className="customer-top">
        <div className="customer-width customer-top-inner">
          <div className="customer-brand">
            {cafe.logoUrl ? <img src={cafe.logoUrl} alt="" /> : <div className="customer-brand-icon"><Coffee size={22} aria-hidden="true" /></div>}
            <span className="customer-brand-name">{cafe.name}</span>
          </div>
          {displayTable && <span className="customer-table"><Utensils size={15} aria-hidden="true" /> {displayTable}</span>}
        </div>
      </header>
      <div className="customer-width">
        <section className="customer-hero">
          <div className="customer-hero-copy">
            <h1>{cafe.name}</h1>
            <p>{cafe.settings?.welcomeMessage || cafe.welcomeMessage || cafe.description || 'Take a look at what’s on the menu today.'}</p>
          </div>
          <img src={cafe.heroUrl || '/menu/cafe.webp'} alt="" fetchPriority="high" />
        </section>
      </div>
      <nav className="customer-toolbar" aria-label="Menu categories">
        <div className="customer-width">
          <div className="customer-toolbar-inner">
            <div className="customer-categories">
              <button type="button" className="customer-category" aria-pressed={!currentCategory} onClick={() => setCategory('all')}>Full menu</button>
              {menu.categories.map(option => <button type="button" key={option.id} className="customer-category" aria-pressed={category === option.id} onClick={() => setCategory(option.id)}>{option.name}</button>)}
            </div>
            <div className="customer-search-box"><Search value={query} onChange={setQuery} placeholder="Search the menu" /></div>
          </div>
        </div>
      </nav>
      <div className="customer-width customer-content">
        {offline && <p className="customer-warning customer-offline" role="status"><WifiOff size={16} /> You’re offline. Your cart will be here when you reconnect.</p>}
        {!qr && !channel && <div className="customer-actions">
          {cafe.settings?.takeawayEnabled !== false && <Button asChild variant="secondary"><Link to={`/menu?cafe=${encodeURIComponent(cafe.slug)}&channel=takeaway`}>Order for pickup</Link></Button>}
          {cafe.settings?.deliveryEnabled && <Button asChild variant="secondary"><Link to={`/menu?cafe=${encodeURIComponent(cafe.slug)}&channel=delivery`}>Order delivery</Link></Button>}
        </div>}
        {!canOrder && !orders && <p className="customer-warning">{channel ? 'This ordering option is currently unavailable.' : qr ? 'Ask a staff member to open this table before placing an order.' : 'For dine-in ordering, scan the QR code on your table.'}</p>}
        {customer?.name && <div className="customer-guest">
          <span>{latestCustomer?.returning || Boolean(customer.visits) ? `Welcome back, ${customer.name.split(' ')[0]}!` : `Welcome, ${customer.name.split(' ')[0]}!`}</span>
          <Button variant="ghost" size="sm" onClick={() => { setProfileError(''); setShowProfile(true) }}>{points !== undefined && cafe.settings?.loyaltyEnabled !== false ? `${points} points` : 'Your profile'}</Button>
        </div>}
        {context && dining && orders > 0 && <DiningSummary
          context={context}
          dining={dining}
          currency={currency}
          fallbackServices={menu.serviceTypes}
          busy={isWorking || offline}
          statusMessage={notice}
          onRequest={id => { void sendService(id) }}
          onBill={() => { void sendService() }}
          onReceipt={() => { void downloadReceipt() }}
          onFeedback={() => { setFeedbackError(''); setShowFeedback(true) }}
          canGiveFeedback={!submittedFeedback}
          sectionRef={trackingRef}
        />}
        {channel && (dining?.session?.closedAt || dining?.fulfillment?.status === 'cancelled') &&
          <Button variant="secondary" onClick={() => { setToken('');setLatestCustomer(null);setSubmittedFeedback(false);setNotice('') }}>Start a new order</Button>}
        <section aria-labelledby="customer-menu-heading">
          <header className="customer-section-title">
            <h2 id="customer-menu-heading">{currentCategory?.name || 'Explore the menu'}</h2>
            {normalizedQuery && <span className="customer-micro" aria-live="polite">{visibleItems.length} {visibleItems.length === 1 ? 'result' : 'results'}</span>}
          </header>
          {visibleItems.length ? <div className="customer-grid">
            {visibleItems.map(item => <Product key={item.id} item={item} currency={currency} onSelect={() => {
              if (cart.attempt) { openCart(); return }
              setItemDialog({ item })
            }} />)}
          </div> : <Empty title={normalizedQuery ? 'No matching items' : 'Nothing on the menu yet'} icon={<Utensils size={22} />}>
            {normalizedQuery && <Button variant="secondary" onClick={() => { setQuery(''); setCategory('all') }}>Clear search</Button>}
          </Empty>}
        </section>
      </div>
      <footer className="customer-width customer-portal-foot">
        <strong>{cafe.name}</strong>
        {cafe.settings?.address && <span>{cafe.settings.address}</span>}
      </footer>
      {(units > 0 || orders > 0) && (
        <motion.div
          className="customer-float"
          initial={reducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : .18 }}
        >
          {orders > 0 && <Button variant="ghost" onClick={scrollToOrders}><ReceiptText size={17} /> Your orders</Button>}
          {units > 0 && <Button onClick={openCart} aria-label={`Open order with ${units} ${units === 1 ? 'item' : 'items'}`}>
            <ShoppingBag size={17} aria-hidden="true" /> {units} {units === 1 ? 'item' : 'items'} <span>{money(total, currency)}</span>
          </Button>}
        </motion.div>
      )}
      {itemDialog && <ItemDialog
        key={itemDialog.item.id + (itemDialog.index ?? 'new')}
        item={itemDialog.item}
        initial={itemDialog.index === undefined ? undefined : cart.lines[itemDialog.index]}
        currency={currency}
        onClose={() => setItemDialog(null)}
        onSave={saveItem}
      />}
      <Dialog
        open={stage !== 'closed' && !itemDialog}
        onOpenChange={open => { if (!open && !isWorking && !itemDialog) setStage('closed') }}
        title={stage === 'identity' ? 'Complete your order' : 'Your order'}
        description={stage === 'identity' ? 'Enter your details to place your order and enjoy rewards on your future visits.' : displayTable || undefined}
        className="customer-overlay"
      >
        {stage === 'identity' && context ? (
          <Identification context={context} requiredEmail={Boolean(cafe.settings?.emailRequired || cafe.emailRequired)} busy={isWorking} write={write} onVerified={completeIdentity} onBack={() => setStage('cart')} />
        ) : (
          <div className="customer-form">
            {cart.lines.map((line, index) => {
              const item = itemsById.get(line.itemId)
              const details = item && getOptionDetails(item, line)
              return <div className="customer-cart-row" key={`${line.itemId}-${index}`}>
                <div>
                  <strong>{item?.name || 'Unavailable item'}</strong>
                  {details?.text && <p className="customer-micro">{details.text}</p>}
                  <div className="customer-actions">
                    {item?.available && !line.rewardId && <Button type="button" variant="ghost" size="sm" disabled={Boolean(cart.attempt)} onClick={() => setItemDialog({ item, index })}>Edit</Button>}
                    <Button type="button" variant="ghost" size="sm" disabled={Boolean(cart.attempt)} onClick={() => updateCart({ ...cart, lines: cart.lines.filter((_, otherIndex) => index !== otherIndex) })}>Remove</Button>
                  </div>
                </div>
                <div className="customer-rows customer-cart-price">
                  <strong>{money((details?.unit || 0) * line.quantity, currency)}</strong>
                  {!cart.attempt && !line.rewardId && <Quantity quantity={line.quantity} onChange={quantity => updateCart({ ...cart, lines: cart.lines.map((entry, otherIndex) => index === otherIndex ? { ...entry, quantity } : entry) })} />}
                </div>
              </div>
            })}
            {units > 0 ? (
              <>
                {isVerified && !cart.attempt && rewards?.map(reward => {
                  const added = cart.lines.some(line => line.rewardId === reward.id)
                  return <div className="customer-total" key={reward.id}>
                    <span><strong>{reward.name}</strong><br /><small>Complimentary {reward.itemName}</small></span>
                    <Button size="sm" variant="secondary" disabled={added} onClick={() => updateCart({
                      ...cart, lines: [...cart.lines, { itemId: reward.menuItemId, quantity: 1, addonIds: [], rewardId: reward.id }],
                    })}>{added ? 'Added' : 'Add reward'}</Button>
                  </div>
                })}
                {isVerified && !cart.attempt && maximumPoints > 0 && cafe.settings?.loyaltyEnabled !== false && <label className="customer-field">
                  Redeem points (up to {maximumPoints})
                  <input type="number" inputMode="numeric" className="customer-input" min={0} max={maximumPoints} value={redeemPoints}
                    onChange={event => updateCart({ ...cart, redeemPoints: Math.min(maximumPoints, Math.max(0, Math.floor(Number(event.target.value) || 0))) })} />
                </label>}
                {channel === 'delivery' && <>
                  <label className="customer-field">Delivery address<textarea className="customer-input" disabled={Boolean(cart.attempt)} value={cart.address ?? ''} maxLength={350}
                    onChange={(event) => updateCart({ ...cart,address:event.target.value })}/></label>
                  <label className="customer-field">Postal code<input className="customer-input" disabled={Boolean(cart.attempt)} value={cart.postalCode ?? ''} maxLength={12}
                    onChange={(event) => updateCart({ ...cart,postalCode:event.target.value })}/></label>
                  <Button variant="secondary" disabled={Boolean(cart.attempt) || !/^[A-Z0-9]{3,10}$/.test(postal)}
                    onClick={() => { if (quotedPostal === postal) void quote.refetch(); else setQuotedPostal(postal) }}>Check delivery area</Button>
                  {quote.isFetching && <Spinner label="Checking delivery area" />}
                  {quote.isError && quotedPostal === postal && <p className="form-error">{errorText(quote.error)}</p>}
                  {deliveryQuote && <p className="customer-micro">{deliveryQuote.name}. Minimum order {money(deliveryQuote.minimumOrder,currency)}.</p>}
                </>}
                {channel === 'takeaway' && <label className="customer-field">Schedule pickup (optional)
                  <input type="datetime-local" className="customer-input" value={cart.pickupAt ?? ''} disabled={Boolean(cart.attempt)}
                    onChange={(event) => updateCart({ ...cart,pickupAt:event.target.value })} />
                </label>}
                <label className="customer-field">
                  Order notes
                  <textarea className="customer-input" rows={2} maxLength={250} value={cart.notes} disabled={Boolean(cart.attempt)} onChange={event => updateCart({ ...cart, notes: event.target.value })} />
                </label>
                <div className="customer-rows customer-estimate">
                  {(tax > 0 || discount > 0) && <div className="customer-total"><span>Subtotal</span><strong>{money(subtotal, currency)}</strong></div>}
                  {discount > 0 && <div className="customer-total"><span>Points discount</span><strong>−{money(discount, currency)}</strong></div>}
                  {fee > 0 && <div className="customer-total"><span>Delivery fee</span><strong>{money(fee,currency)}</strong></div>}
                  {tax > 0 && <div className="customer-total"><span>Estimated tax</span><strong>{money(tax, currency)}</strong></div>}
                  <div className="customer-total"><span>Estimated total</span><strong>{money(total, currency)}</strong></div>
                </div>
                {!canOrder && <p className="customer-warning">{orders && channel ? 'You already have an order for this checkout.' : 'Ordering is unavailable here.'}</p>}
                {invalidCartLines && !cart.attempt && <p className="customer-warning" role="alert">Some items or options have changed. Edit or remove them to continue.</p>}
                {checkoutError && <p className="customer-warning" role="alert">{checkoutError}</p>}
                {cart.attempt && <p className="customer-warning">We couldn’t confirm your last attempt. Retry to check for the existing order or submit the same one.</p>}
                <Button onClick={startCheckout} disabled={isWorking || !canOrder || ((invalidCartLines || invalidDelivery) && !cart.attempt) || offline}>
                  {isWorking ? 'Placing order…' : cart.attempt ? 'Retry order' : 'Place order'}<ArrowRight size={17} aria-hidden="true" />
                </Button>
              </>
            ) : <Empty title="Your order is empty" icon={<ShoppingBag size={22} />}>
              <Button variant="secondary" onClick={() => setStage('closed')}>Back to menu</Button>
            </Empty>}
          </div>
        )}
      </Dialog>
      {showFeedback && <Feedback busy={isWorking} note={feedbackError} onClose={() => setShowFeedback(false)} onSubmit={sendFeedback} />}
      {showProfile && customer && <Profile customer={customer} loyalty={loyalty} busy={isWorking} error={profileError} onClose={() => setShowProfile(false)} onSave={updateProfile} />}
    </main>
  )
}

export default function Customer() {
  const { qr } = useParams<{ qr: string }>()
  const [params] = useSearchParams()
  const cafe = params.get('cafe')?.slice(0, 100)
  const requestedChannel = params.get('channel')
  const channel = !qr && (requestedChannel === 'takeaway' || requestedChannel === 'delivery') ? requestedChannel : undefined
  useLive('customer', qr, cafe)
  const path = qr ? `/public/menu?qr=${encodeURIComponent(qr)}` : cafe ? `/public/menu?cafe=${encodeURIComponent(cafe)}` : '/public/menu'
  const menu = useRead<Menu>(path, 'public')
  const lastMenu = useRef<{ path: string; menu: Menu }>(null)
  const displayed = menu.data || (!menu.isError && lastMenu.current?.path === path ? lastMenu.current.menu : undefined)
  useEffect(() => {
    if (menu.data) lastMenu.current = { path, menu: menu.data }
  }, [path, menu.data])
  if (displayed) {
    const key = cartKey(qr || channel, displayed)
    return <CustomerMenu key={key} storageKey={key} menu={displayed} qr={qr} channel={channel} />
  }
  return <main className="customer customer-width customer-standalone">
    {menu.isLoading || menu.isFetching ? <Spinner label="Loading the menu" /> : (
      <Empty title={qr ? 'The table menu is unavailable' : 'The menu is unavailable'} icon={<ChefHat size={24} />}>
        <p>{menu.error ? errorText(menu.error) : 'Check the table QR code and try again.'}</p>
        <Button variant="secondary" onClick={() => { void menu.refetch() }}>Try again</Button>
      </Empty>
    )}
  </main>
}

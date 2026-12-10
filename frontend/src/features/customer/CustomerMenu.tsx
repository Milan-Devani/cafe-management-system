import { useState, useRef, useMemo, useEffect } from 'react'
import { useReducedMotion, motion } from 'motion/react'
import { Utensils, WifiOff, ReceiptText, ShoppingBag, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Table, Menu, MenuItem, OtpVerification, Dining, Reward, Loyalty, Cart, CartLine, Order, CustomerProfile, CheckoutContext } from './types'
import { loadCart, getOptionDetails, persistCart, emptyCart } from './cart'
import { useCustomerToken, useSetCustomerToken, useAction, useRead, errorText, apiBase, money } from '../../shared/api/client'
import { joinLabels, Product, ItemDialog } from './MenuProduct'
import { orderNumber } from '../../shared/models'
import { Identification, Feedback, Profile, type ProfileInput } from './GuestForms'
import { Search, Button, Empty, Dialog, Spinner } from '../../shared/ui'
import { DiningSummary } from './DiningSummary'
import { CartItems } from './CartItems'
import { MenuHeader } from './MenuHeader'

function tableName(table?: Table | null) {
  if (!table) return ''
  return table.name || table.label || (table.number == null ? '' : `Table ${table.number}`)
}

export function CustomerMenu({ menu, qr, channel, storageKey }: { menu: Menu; qr?: string; channel?: 'takeaway' | 'delivery'; storageKey: string }) {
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

  async function updateProfile(data: ProfileInput) {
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
      <MenuHeader cafe={cafe} displayTable={displayTable} />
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
            <CartItems cart={cart} itemsById={itemsById} currency={currency} onChange={updateCart} onEdit={(item, index) => setItemDialog({ item, index })} />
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

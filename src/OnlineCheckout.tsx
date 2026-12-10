import { useEffect, useRef, useState } from 'react'
import { errorText, useAction, useRead } from './client'
import { Button, Spinner } from './ui'

type Intent = { id: string; status: string; provider: string; checkoutUrl: string | null }
type State = { provider: string | null; intent: Intent | null }
export type CheckoutContext = { qr: string } | { channel: 'takeaway' | 'delivery'; cafe: string }
const providerNames: Record<string,string> = { razorpay: 'Razorpay', cashfree: 'Cashfree' }

export function GuestCheckout({ context, ready }: { context: CheckoutContext; ready: boolean }) {
  const query = useRead<State>('/customer/checkout','customer')
  const [act, { isLoading }] = useAction()
  const [notice, setNotice] = useState('')
  const [error,setError] = useState('')
  const checkedReturn = useRef(false)
  const intent = query.data?.intent
  const active = intent && ['creating','open'].includes(intent.status)
  async function verify(id: string) {
    setError('')
    setNotice('')
    try {
      const response = await act<Intent>({ path: `/customer/checkout/${id}/reconcile`, audience: 'customer' })
      setNotice(response.status === 'paid' ? 'Payment confirmed.' : response.status === 'expired' || response.status === 'cancelled'
        ? 'This checkout is closed.' : 'The provider has not confirmed payment yet.')
    } catch (failure) { setError(errorText(failure)) }
  }
  useEffect(() => {
    if (checkedReturn.current || !query.data) return
    checkedReturn.current = true
    const url = new URL(window.location.href)
    const reference = url.searchParams.get('checkout')
    if (!reference) return
    for (const key of [...url.searchParams.keys()]) {
      if (key === 'checkout' || key.startsWith('razorpay_')) url.searchParams.delete(key)
    }
    window.history.replaceState(window.history.state,'',url)
    if (reference === query.data.intent?.id) void verify(reference)
  }, [query.data])

  async function start() {
    setError('')
    setNotice('')
    try {
      const response = await act<Intent>({ path: '/customer/checkout', body: context, audience: 'customer' })
      if (response.checkoutUrl && response.status === 'open') window.location.assign(response.checkoutUrl)
      else setNotice('Check the payment status to continue.')
    } catch (failure) { setError(errorText(failure)); void query.refetch() }
  }
  if (!query.data?.provider && !active && !notice && !error) return null
  return <div className="form-stack">
    {active ? <div className="customer-panel-action">
      {intent.checkoutUrl && <Button asChild><a href={intent.checkoutUrl}>Continue to payment</a></Button>}
      <Button variant="secondary" disabled={isLoading} onClick={() => void verify(intent.id)}>Check payment status</Button>
    </div> : ready && query.data?.provider && intent?.status !== 'paid'
      ? <div className="customer-panel-action"><Button disabled={isLoading} onClick={() => void start()}>
        {isLoading ? <Spinner /> : `Pay online with ${providerNames[query.data.provider]}`}
      </Button></div> : null}
    {notice && <p className="customer-micro" role="status">{notice}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>
}

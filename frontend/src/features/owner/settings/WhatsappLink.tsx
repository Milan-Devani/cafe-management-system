import { useEffect, useState } from 'react'
import { useAction, useRead, errorText } from '../../../shared/api/client'
import { Button, Spinner } from '../../../shared/ui'

type LinkStatus = { status: 'disconnected' | 'connecting' | 'qr' | 'connected'; qr: string | null }

export function WhatsappLink() {
  const state = useRead<LinkStatus>('/owner/whatsapp')
  const [connect, action] = useAction()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!state.data) return
    const timer = window.setInterval(() => { void state.refetch() }, 5000)
    return () => window.clearInterval(timer)
  }, [state.data?.status, state.refetch])
  async function start() {
    setError('')
    try { await connect({ path: '/owner/whatsapp/connect' }); await state.refetch() }
    catch (failure) { setError(errorText(failure)) }
  }
  return <section className="panel editing-panel form-stack">
    <h2>WhatsApp connection</h2>
    {state.isLoading ? <Spinner /> : state.error ? <p className="form-error">{errorText(state.error)}</p> : <>
      <p>Status: {state.data?.status === 'connected' ? 'Connected' : state.data?.status === 'qr' ? 'Ready to scan' : state.data?.status === 'connecting' ? 'Connecting' : 'Disconnected'}</p>
      {state.data?.qr && <><p>On your phone, open WhatsApp → Linked devices → Link a device, then scan this code.</p><img src={state.data.qr} alt="WhatsApp linking QR code" width={240} height={240} /></>}
      {state.data?.status === 'disconnected' && <div><Button type="button" onClick={start} disabled={action.isLoading}>Connect WhatsApp</Button></div>}
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>
}

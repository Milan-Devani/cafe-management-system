import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BellRing } from 'lucide-react'
import { useAction, useRead, errorText } from './api/client'
import { announceHindi } from './announcements'
import { Button } from './ui'
import './staff-alerts.css'

type RequestAlert = { id: string; type: string; notes?: string; tableName: string; createdAt: string }
type BillAlert = { id: string; tableName: string; createdAt: string }
type Alert = { kind: 'request' | 'bill'; id: string; title: string; tableName: string; notes?: string; createdAt: string }

function requestName(title: string) {
  const normalized = title.toLowerCase()
  if (normalized.includes('water')) return 'पानी'
  if (normalized.includes('bill')) return 'बिल'
  if (normalized.includes('tissue') || normalized.includes('napkin')) return 'टिशू'
  if (normalized.includes('cutlery') || normalized.includes('spoon') || normalized.includes('fork')) return 'कटलरी'
  if (normalized.includes('waiter') || normalized.includes('server')) return 'वेटर'
  return title
}

export function StaffAlerts({ sound, announceOrders = false }: { sound: boolean; announceOrders?: boolean }) {
  const query = useRead<{ requests: RequestAlert[]; bills: BillAlert[]; newOrders: { id: string }[] }>('/staff/alerts')
  const [write, mutation] = useAction()
  const [error, setError] = useState('')
  const [dialogTarget, setDialogTarget] = useState<Element | null>(null)
  const seen = useRef<Set<string> | null>(null)
  const seenOrders = useRef<Set<string> | null>(null)
  const alerts = useMemo<Alert[]>(() => [
    ...(query.data?.requests ?? []).map(item => ({ ...item, kind: 'request' as const, title: item.type })),
    ...(query.data?.bills ?? []).map(item => ({ ...item, kind: 'bill' as const, title: 'Bill requested' })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [query.data])

  useEffect(() => {
    if (!query.data) return
    const known = seen.current
    const key = (alert: Alert) => `${alert.kind}:${alert.id}:${alert.createdAt}`
    const added = known ? alerts.filter(alert => !known.has(key(alert))) : []
    if (sound && added.length) {
      const first = added[0]
      announceHindi(first.kind === 'bill' ? `${first.tableName} से बिल की रिक्वेस्ट आई है` : `${first.tableName} से ${requestName(first.title)} की रिक्वेस्ट आई है`)
    }
    seen.current = new Set([...(known ?? []), ...alerts.map(key)])
  }, [alerts, query.data, sound])

  useEffect(() => {
    if (!query.data) return
    const orders = query.data.newOrders ?? []
    if (announceOrders && sound && seenOrders.current && orders.some(order => !seenOrders.current!.has(order.id))) {
      announceHindi('नया ऑर्डर आया है')
    }
    seenOrders.current = new Set([...(seenOrders.current ?? []), ...orders.map(order => order.id)])
  }, [query.data, sound, announceOrders])

  useEffect(() => {
    const timer = window.setInterval(() => { void query.refetch() }, 15000)
    return () => window.clearInterval(timer)
  }, [query.refetch])

  useEffect(() => {
    const update = () => {
      const dialogs = document.querySelectorAll('.dialog-content[role="dialog"][data-state="open"]')
      setDialogTarget(dialogs.length ? dialogs[dialogs.length - 1] : null)
    }
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  const current = alerts[0]
  async function decide(decision: 'approve' | 'decline') {
    if (!current) return
    setError('')
    try {
      await write({ path: `/staff/alerts/${current.kind}/${current.id}`, method: 'PATCH', body: { decision, createdAt: current.createdAt } })
    } catch (failure) {
      setError(errorText(failure))
      void query.refetch()
    }
  }
  if (!current && query.isError) return <aside className="staff-alert" aria-label="Guest service alerts unavailable" role="status">
    <strong>Guest alerts unavailable</strong><p>Check the connection and try again.</p>
    <Button variant="secondary" onClick={() => { void query.refetch() }}>Retry</Button>
  </aside>
  if (!current) return null
  const popup = <aside className={`staff-alert${dialogTarget ? ' staff-alert-in-dialog' : ''}`} aria-label="Guest service alert" aria-live="polite">
    <div className="staff-alert-heading"><span className="staff-alert-icon"><BellRing size={19} aria-hidden="true" /></span>
      <div><strong>Guest request</strong><small>{alerts.length > 1 ? `${alerts.length} requests waiting` : 'Needs your attention'}</small></div></div>
    <div className="staff-alert-content"><strong>{current.tableName}</strong><p>{current.title}</p>
      {current.notes && <small>{current.notes}</small>}
      {current.kind === 'bill' && <small>Approving acknowledges the request. Record payment separately.</small>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="staff-alert-actions">
      <Button variant="secondary" disabled={mutation.isLoading} onClick={() => void decide('decline')}>Decline</Button>
      <Button disabled={mutation.isLoading} onClick={() => void decide('approve')}>Approve</Button>
    </div>
  </aside>
  return dialogTarget ? createPortal(popup, dialogTarget) : popup
}

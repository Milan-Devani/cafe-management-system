import { Inbox, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'

const statusLabels: Record<string, string> = { new: 'New order', preparing: 'Preparing', in_progress: 'In progress', dine_in: 'Dine-in', pos: 'Counter', acknowledged: 'Acknowledged', paid: 'Paid' }
export function statusText(value: string) {
  return statusLabels[value] || (value ? value[0].toUpperCase() + value.slice(1).replaceAll('_', ' ') : 'Unknown')
}

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value}`}>{statusText(value)}</span>
}

export function Empty({ title, children, icon = <Inbox size={22} /> }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="empty"><span className="empty-icon">{icon}</span><strong>{title}</strong>{children && <div>{children}</div>}</div>
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status"><LoaderCircle size={19} /><span className="sr-only">{label}</span></span>
}

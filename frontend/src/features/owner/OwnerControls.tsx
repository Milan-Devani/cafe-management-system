import type { ReactNode } from 'react'
import { Empty, Button } from '../../shared/ui'
import { errorText } from '../../shared/api/client'

export function DataState({ loading, error, retry, children }: { loading: boolean; error: unknown; retry: () => unknown; children: ReactNode }) {
  if (loading) return <div className="skeleton" role="status" aria-label="Loading" />
  if (error) return <div className="panel"><Empty title={errorText(error)}><Button variant="secondary" onClick={retry}>Try again</Button></Empty></div>
  return children
}

export function SwitchTabs({ value, onChange, tabs }: { value: string; onChange: (value: string) => void; tabs: [string,string][] }) {
  return <div className="module-tabbar tabbar-spacing" aria-label="Section">{tabs.map(([key, label]) => <Button key={key} variant={key === value ? 'primary' : 'secondary'} size="sm" onClick={() => onChange(key)} aria-pressed={key === value}>{label}</Button>)}</div>
}

import { useState } from 'react'
import { Check, Bell } from 'lucide-react'
import type { StaffSession, ServiceRequest } from '../../../shared/models'
import { useRead, useAction, errorText } from '../../../shared/api/client'
import { SwitchTabs, DataState } from '../OwnerControls'
import { RecordCollection, type RecordConfig } from '../records/RecordCollection'
import { Select, Status, Button, Empty } from '../../../shared/ui'
import { canManageOwnerWorkspace } from '../permissions'
import { Elapsed } from './Elapsed'

export function Requests({ session }: { session: StaffSession }) {
  const canEdit = canManageOwnerWorkspace(session.user.role)
  const [view, setView] = useState('requests')
  const [filter, setFilter] = useState('active')
  const [error, setError] = useState('')
  const query = useRead<ServiceRequest[]>(view === 'requests' ? '/owner/requests?limit=100' : null)
  const [save, { isLoading }] = useAction()
  const process = async (id: string, status: string) => {
    setError('')
    try { await save({ path: `/owner/requests/${id}`, method: 'PATCH', body: { status } }) }
    catch (failure) { setError(errorText(failure)) }
  }
  const active = ['pending','requested','acknowledged','in_progress']
  const items = (query.data ?? []).filter((item) => filter === 'all' || (filter === 'active' ? active.includes(item.status) : item.status === filter))
  return <>
    {canEdit && <SwitchTabs value={view} onChange={setView} tabs={[['requests','Guest requests'],['types','Request types']]} />}
    {view === 'types' ? <RecordCollection cafe={session.cafe} config={requestTypes} /> : <>
      <div className="module-toolbar"><Select value={filter} onValueChange={setFilter} ariaLabel="Request status" options={[{ value: 'active', label: 'Active requests' }, { value: 'completed', label: 'Completed' }, { value: 'all', label: 'All requests' }]} /></div>
      {error && <div className="message-box" role="alert">{error}</div>}
      <DataState loading={query.isLoading} error={query.error} retry={query.refetch}>
        <div className="panel table-wrap">{items.length ? <table className="data-table"><thead><tr><th>Request</th><th>Table</th><th>Waiting</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {items.map((item) => <tr key={item.id}><td><strong>{item.type}</strong><small>{item.notes}</small></td><td>{item.tableName}</td><td>{active.includes(item.status) ? <Elapsed since={item.createdAt} /> : '—'}</td><td><Status value={item.status} /></td><td className="inline-actions">
            {['pending','requested'].includes(item.status) && <Button variant="secondary" size="sm" onClick={() => process(item.id, 'acknowledged')} disabled={isLoading}>Acknowledge</Button>}
            {active.includes(item.status) && <Button size="sm" onClick={() => process(item.id, 'completed')} disabled={isLoading}><Check size={15} /> Complete</Button>}
          </td></tr>)}
        </tbody></table> : <Empty title="No requests in this view" icon={<Bell size={22} />} />}</div>
      </DataState>
    </>}
  </>
}

const requestTypes: RecordConfig = { path: 'request-types', noun: 'request type', create: 'Add request type', archive: true, fields: [
  { key: 'name', label: 'Request name', required: true }, { key: 'icon', label: 'Icon', kind: 'select', options: [['bell','Bell'],['droplets','Water'],['utensils','Cutlery'],['receipt','Bill']], initial: 'bell' },
  { key: 'sortOrder', label: 'Display order', kind: 'number', initial: 0 }, { key: 'active', label: 'Visible to guests', kind: 'boolean', initial: true },
], columns: [{ key: 'name', label: 'Request' }, { key: 'sortOrder', label: 'Display order' }, { key: 'active', label: 'Status', kind: 'status' }] }

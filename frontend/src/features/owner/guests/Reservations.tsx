import { useState } from 'react'
import type { Cafe, Table } from '../../../shared/models'
import { useRead } from '../../../shared/api/client'
import { type RecordConfig, RecordCollection } from '../records/RecordCollection'
import { statusText } from '../../../shared/ui'
import { SwitchTabs } from '../OwnerControls'

export function Reservations({ cafe }: { cafe: Cafe }) {
  const [view, setView] = useState('reservations')
  const floor = useRead<Table[]>('/owner/tables?limit=100')
  const reservation = view === 'reservations'
  const status = reservation ? ['pending','confirmed','seated','cancelled','no_show'] : ['waiting','notified','seated','cancelled','no_show']
  const viewConfig: RecordConfig = { path: view, noun: reservation ? 'reservation' : 'party', create: reservation ? 'Add reservation' : 'Add party', fields: [
    { key: 'name', label: 'Guest name', required: true }, { key: 'phone', label: 'Phone', kind: 'tel' },
    { key: 'guests', label: 'Guests', kind: 'number', initial: 2, min: 1 },
    ...(reservation ? [{ key: 'startsAt', label: 'Booking date and time', kind: 'datetime' as const, required: true }, {
      key: 'tableId', label: 'Assigned table', kind: 'select' as const, options: (floor.data ?? []).map((item): [string,string] => [item.id, item.name]),
    }] : []),
    { key: 'status', label: 'Status', kind: 'select', options: status.map((value) => [value, statusText(value)]), initial: status[0] },
    { key: 'notes', label: 'Notes', kind: 'textarea' },
  ], columns: [{ key: 'name', label: 'Guest' }, { key: 'guests', label: 'Guests' },
    ...(reservation ? [{ key: 'startsAt', label: 'Booking', kind: 'datetime' as const }] : []), { key: 'status', label: 'Status', kind: 'status' }] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['reservations','Reservations'],['waitlist','Waitlist']]} /><RecordCollection key={view} config={viewConfig} cafe={cafe} /></>
}

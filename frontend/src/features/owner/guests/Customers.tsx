import { useState } from 'react'
import type { StaffSession, MenuItem } from '../../../shared/models'
import { useRead } from '../../../shared/api/client'
import { type RecordConfig, RecordCollection } from '../records/RecordCollection'
import { SwitchTabs } from '../OwnerControls'

export function Customers({ session }: { session: StaffSession }) {
  const cafe = session.cafe
  const marketingOnly = session.user.role === 'marketing'
  const [view, setView] = useState(marketingOnly ? 'campaigns' : 'customers')
  const menu = useRead<MenuItem[]>(view === 'rewards' ? '/owner/menu?limit=100' : null)
  const options = (menu.data ?? []).map((item): [string,string] => [item.id,item.name])
  const config: RecordConfig = view === 'rewards' ? { path: 'rewards', noun: 'reward', create: 'Add complimentary rule', archive: true, fields: [
    { key: 'name', label: 'Offer name', required: true }, { key: 'menuItemId', label: 'Complimentary item', kind: 'select', options, required: true },
    { key: 'minVisits', label: 'Minimum completed visits', kind: 'number', initial: 1 }, { key: 'minSpend', label: 'Minimum spend', kind: 'money', initial: 0 },
    { key: 'expiresAt', label: 'Expiry', kind: 'datetime' }, { key: 'enabled', label: 'Offer enabled', kind: 'boolean', initial: true },
  ], columns: [{ key: 'name', label: 'Offer' }, { key: 'menuItemId', label: 'Item', values: options }, { key: 'minVisits', label: 'Completed visits' }, { key: 'enabled', label: 'Status', kind: 'status' }] }
    : view === 'campaigns' ? { path: 'campaigns', noun: 'campaign', create: 'Add campaign', fields: [
      { key: 'name', label: 'Campaign name', required: true }, { key: 'templateName', label: 'Approved WhatsApp template name', required: true },
      ...(import.meta.env.VITE_WHATSAPP_LINKED_ENABLED === 'true' ? [{ key: 'baileysMessage', label: 'Linked WhatsApp message (optional)' }] : []),
      { key: 'templateLanguage', label: 'Template language code', initial: 'en' }, { key: 'inactivityDays', label: 'Days since last visit', initial: 30, min: 1, kind: 'number' },
      { key: 'status', label: 'Campaign status', kind: 'select', options: [['draft','Draft'],['active','Active'],['paused','Paused']], initial: 'draft' },
    ], columns: [{ key: 'name', label: 'Campaign' }, { key: 'templateName', label: 'Template' }, { key: 'inactivityDays', label: 'Inactivity (days)' }, { key: 'status', label: 'Status', kind: 'status' }] }
    : { path: 'customers', noun: 'customer', readOnly: true, detail: true, fields: [], columns: [
      { key: 'name', label: 'Customer' }, { key: 'phone', label: 'Mobile' }, { key: 'visits', label: 'Visits' }, { key: 'points', label: 'Points' },
      { key: 'lastVisitAt', label: 'Last visit', kind: 'date' }, { key: 'marketingConsent', label: 'WhatsApp consent', kind: 'yesno' },
    ] }
  return <>{!marketingOnly && <SwitchTabs value={view} onChange={setView} tabs={[['customers','Customer directory'],['rewards','Complimentary rules'],['campaigns','WhatsApp campaigns']]} />}<RecordCollection key={view} config={config} cafe={cafe} /></>
}

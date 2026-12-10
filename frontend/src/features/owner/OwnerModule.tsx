import { useParams, Link } from 'react-router-dom'
import type { StaffSession } from '../../shared/models'
import { Orders } from './dining/Orders'
import { Tables } from './dining/Tables'
import { MenuManager } from './catalog/MenuManager'
import { Requests } from './dining/Requests'
import { OwnerFulfillment } from './fulfillment/OwnerFulfillment'
import { Inventory } from './inventory/Inventory'
import { Customers } from './guests/Customers'
import { Reservations } from './guests/Reservations'
import { Finances } from './finance/Finances'
import { CashRegister } from './finance/CashRegister'
import { Reports } from './finance/Reports'
import { SettingsModule } from './settings/SettingsModule'
import { PartnerIntegrations } from './integrations/PartnerIntegrations'
import { Empty, Button } from '../../shared/ui'

const headers: Record<string, [string, string]> = {
  orders: ['Live orders', 'Follow tickets from first order to table service.'],
  tables: ['Tables & QR', 'Seat guests, settle table bills and keep the floor ready.'],
  requests: ['Service requests', 'Acknowledge and complete requests from seated guests.'],
  fulfillment: ['Pickup & delivery', 'Track orders through kitchen preparation, handoff and collection.'],
  menu: ['Menu management', 'Edit what guests see when they scan a table QR.'],
  inventory: ['Inventory', 'Track ingredients and the recipes that use them.'],
  customers: ['Customers & rewards', 'Browse verified guest profiles and manage return-visit offers.'],
  reservations: ['Reservations & waitlist', 'Organize upcoming bookings and walk-in parties.'],
  expenses: ['Billing & expenses', 'Record operating expenses and view confirmed income.'],
  'cash-register': ['Cash register', 'Count the drawer and save the daily closing balance.'],
  reports: ['Business reports', 'Review café performance over time and export your numbers.'],
  settings: ['Café settings', 'Manage your café details, dining preferences and staff access.'],
  integrations: ['Delivery integrations', 'View partner connection status and test local kitchen tickets.'],
}

export function OwnerModule({ module: propModule, session }: { module?: string; session: StaffSession }) {
  const params = useParams()
  const module = propModule || params.module || 'orders'
  const [title, subtitle] = headers[module] ?? ['Workspace', '']
  return <div key={module}>
    <header className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div></header>
    {module === 'orders' && <Orders session={session} />}
    {module === 'tables' && <Tables session={session} />}
    {module === 'menu' && <MenuManager cafe={session.cafe} />}
    {module === 'requests' && <Requests session={session} />}
    {module === 'fulfillment' && <OwnerFulfillment session={session} />}
    {module === 'inventory' && <Inventory cafe={session.cafe} />}
    {module === 'customers' && <Customers session={session} />}
    {module === 'reservations' && <Reservations cafe={session.cafe} />}
    {module === 'expenses' && <Finances session={session} />}
    {module === 'cash-register' && <CashRegister cafe={session.cafe}/>}
    {module === 'reports' && <Reports cafe={session.cafe} />}
    {module === 'settings' && <SettingsModule session={session} />}
    {module === 'integrations' && <PartnerIntegrations canManage={session.user.role === 'owner'}/>}
    {!headers[module] && <Empty title="Tool not found"><Button asChild variant="secondary"><Link to="/owner">Back to the workspace</Link></Button></Empty>}
  </div>
}

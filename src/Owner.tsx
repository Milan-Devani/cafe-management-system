import { useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeftRight, ArrowUpRight, Bell, CalendarDays, ChartNoAxesCombined, ChevronDown, ChevronRight, ClipboardList,
  Coffee, CookingPot, DoorOpen, LayoutDashboard, LayoutGrid, LogOut, Menu, PackageOpen, Search as SearchIcon,
  Settings, ShoppingBag, SquareMenu, UsersRound, Wallet, type LucideIcon,
} from 'lucide-react'
import { useLive, useRead } from './client'
import { Dashboard } from './Dashboard'
import { OwnerModule } from './OwnerModule'
import { StaffGate } from './StaffGate'
import { type DashboardData, type StaffSession, orderNumber } from './models'
import { ActionMenu, Button, Dialog, Empty, Search, statusText } from './ui'

const groups: { label: string; items: { label: string; path: string; icon: LucideIcon; roles?: string[] }[] }[] = [
  { label: 'Overview', items: [
    { label: 'Dashboard', path: '/owner', icon: LayoutDashboard },
  ] },
  { label: 'Café operations', items: [
    { label: 'Live orders', path: '/owner/orders', icon: ClipboardList, roles: ['waiter', 'cashier', 'delivery'] },
    { label: 'Tables & QR', path: '/owner/tables', icon: LayoutGrid, roles: ['waiter', 'cashier'] },
    { label: 'Service requests', path: '/owner/requests', icon: Bell, roles: ['waiter'] },
    { label: 'Kitchen display', path: '/kitchen', icon: CookingPot, roles: ['waiter', 'cashier'] },
  ] },
  { label: 'Menu & inventory', items: [
    { label: 'Menu management', path: '/owner/menu', icon: SquareMenu },
    { label: 'Inventory', path: '/owner/inventory', icon: PackageOpen, roles: ['inventory'] },
  ] },
  { label: 'Customers & growth', items: [
    { label: 'Customers', path: '/owner/customers', icon: UsersRound, roles: ['marketing'] },
    { label: 'Reservations', path: '/owner/reservations', icon: CalendarDays, roles: ['waiter'] },
  ] },
  { label: 'Finance & reports', items: [
    { label: 'Billing & expenses', path: '/owner/expenses', icon: Wallet, roles: ['cashier', 'accountant', 'accounting'] },
    { label: 'Reports', path: '/owner/reports', icon: ChartNoAxesCombined, roles: ['accountant', 'accounting'] },
  ] },
  { label: 'Administration', items: [
    { label: 'Settings', path: '/owner/settings', icon: Settings },
  ] },
]

export default function Owner() {
  return <StaffGate portal="owner">{(session, logout) => <Workspace session={session} logout={logout} />}</StaffGate>
}

function Workspace({ session, logout }: { session: StaffSession; logout: () => void }) {
  useLive('staff')
  const navigate = useNavigate()
  const location = useLocation()
  const [sideOpen, setSideOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [showNotices, setShowNotices] = useState(false)
  const [filter, setFilter] = useState('')
  const canManage = ['owner', 'manager', 'admin'].includes(session.user.role)
  const nav = groups.map((group) => ({ ...group, items: group.items.filter((item) => canManage || item.roles?.includes(session.user.role)) }))
  const links = nav.flatMap((group) => group.items)
  const section = links.find((item) => item.path === location.pathname)?.label ?? 'Workspace'
  const statusData = useRead<DashboardData>(canManage ? '/owner/dashboard?days=7' : null)
  const requests = statusData.data?.requests.filter((item) => ['requested','acknowledged','in_progress'].includes(item.status)) ?? []
  const orders = statusData.data?.orders.filter((item) => ['new','ready'].includes(item.status)) ?? []
  const notifications = requests.length + orders.length
  const initials = (session.user.name || session.user.email).split(/[ @]+/).filter(Boolean).slice(0,2).map((part) => part[0].toUpperCase()).join('')
  const openSearch = () => {
    setFilter('')
    setSearchOpen(true)
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openSearch()
      }
      if (event.key === 'Escape') setSideOpen(false)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useEffect(() => { setSideOpen(false) }, [location.pathname])
  const menuLink = `/menu?cafe=${encodeURIComponent(session.cafe.slug)}`
  return <div className="workspace">
    {sideOpen && <button aria-label="Close navigation" className="sidebar-backdrop" onClick={() => setSideOpen(false)} />}
    <aside className={`sidebar ${sideOpen ? 'sidebar-open' : ''}`} aria-label="Café navigation">
      <Link className="sidebar-brand" to={links[0]?.path ?? '/owner'}>
        {session.cafe.logoUrl ? <img className="cafe-logo" src={session.cafe.logoUrl} alt="" /> : <span className="brand-mark"><Coffee size={20} /></span>}
        <span className="sidebar-brand-name"><b>{session.cafe.name}</b><small>Café workspace</small></span>
      </Link>
      <nav className="nav-groups">
        {nav.filter((group) => group.items.length > 0).map((group) => <section key={group.label}>
          <h2>{group.label}</h2>
          {group.items.map(({ path, label, icon: Icon }) => <NavLink className="nav-link" end={path === '/owner'} key={path} to={path}><Icon size={16} strokeWidth={1.8} />{label}{path === '/kitchen' && <ArrowUpRight size={13} className="nav-external" />}</NavLink>)}
        </section>)}
      </nav>
      <div className="sidebar-footer">
        <ActionMenu trigger={<Button variant="ghost" className="account-trigger" aria-label="Account menu">
          <span className="avatar">{initials}</span><span>{session.user.name || session.user.email}<small>{statusText(session.user.role)}</small></span><ChevronDown size={14} className="account-caret" />
        </Button>} items={[
          { label: 'Open guest menu', icon: <DoorOpen size={16} />, action: () => navigate(menuLink) },
          { label: 'Switch to kitchen', icon: <ArrowLeftRight size={16} />, action: () => navigate('/kitchen') },
          { label: 'Sign out', icon: <LogOut size={16} />, action: logout },
        ]} />
      </div>
    </aside>
    <div className="workspace-main">
      <header className="topbar">
        <div className="topbar-left">
          <Button variant="ghost" size="icon" className="mobile-nav" aria-label="Open navigation" aria-expanded={sideOpen} onClick={() => setSideOpen(true)}><Menu size={21} /></Button>
          <div className="breadcrumb"><span>Workspace</span><ChevronRight size={13} /><strong>{section}</strong></div>
        </div>
        <div className="topbar-actions">
          <Button variant="secondary" size="sm" className="search-trigger" onClick={openSearch} aria-label="Search workspace"><SearchIcon size={15} /><span className="search-label">Search</span><kbd className="keyboard">Ctrl K</kbd></Button>
          <Button variant="ghost" size="icon" aria-label={`Notifications, ${notifications} active`} className="notification-button" onClick={() => setShowNotices(true)}>
            <Bell size={18} />{notifications > 0 && <span className="notification-count">{notifications}</span>}
          </Button>
        </div>
      </header>
      <main className="shell-content" id="main-content">
        <Routes>
          <Route index element={canManage ? <Dashboard cafe={session.cafe} /> : links[0] ? <OwnerModule module={links[0].path.split('/').at(-1)!} session={session} /> : <Empty title="No tools assigned">Ask your manager to check your account permissions.</Empty>} />
          <Route path=":module" element={<OwnerModule session={session} />} />
        </Routes>
      </main>
    </div>
    <Dialog open={searchOpen} onOpenChange={setSearchOpen} title="Find a tool">
      <Search value={filter} onChange={setFilter} placeholder="Search tools" />
      <div className="command-list">
        {links.filter((item) => item.label.toLowerCase().includes(filter.toLowerCase())).map(({ path, label, icon: Icon }) => <Button key={path} variant="ghost" onClick={() => { navigate(path); setSearchOpen(false) }}><Icon size={16} />{label}</Button>)}
        {!links.some((item) => item.label.toLowerCase().includes(filter.toLowerCase())) && <Empty title="No matching tools" />}
      </div>
    </Dialog>
    <Dialog open={showNotices} onOpenChange={setShowNotices} title="Service notifications">
      {notifications ? <div className="notice-list">
        {requests.map((request) => <button key={request.id} className="notice" onClick={() => { navigate('/owner/requests'); setShowNotices(false) }}><Bell size={17} /><div><strong>{request.type}</strong><small>{request.tableName}</small></div><ChevronRight size={15} /></button>)}
        {orders.map((order) => <button key={order.id} className="notice" onClick={() => { navigate('/owner/orders'); setShowNotices(false) }}><ShoppingBag size={17} /><div><strong>{statusText(order.status)} {orderNumber(order.number)}</strong><small>{order.tableName || statusText(order.source)}</small></div><ChevronRight size={15} /></button>)}
      </div> : <Empty title="You’re caught up">New orders and table requests will appear here.</Empty>}
    </Dialog>
  </div>
}

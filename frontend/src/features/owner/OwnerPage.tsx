import { lazy, useState, useEffect, Suspense } from 'react'
import {
  type LucideIcon, LayoutDashboard, ClipboardList, LayoutGrid, Bell, Truck, CookingPot, SquareMenu, PackageOpen, UsersRound, CalendarDays, Wallet, Receipt, ChartNoAxesCombined, Plug, Settings, Coffee, ArrowUpRight, ChevronDown, DoorOpen, ArrowLeftRight, LogOut, Menu, ChevronRight, Search as SearchIcon,
} from 'lucide-react'
import { useNavigate, useLocation, Link, NavLink, Routes, Route } from 'react-router-dom'
import { StaffGate } from '../staff/StaffGate'
import { type StaffSession, dateLabel } from '../../shared/models'
import { useLive, useAction, useRead, errorText } from '../../shared/api/client'
import { ActionMenu, Button, statusText, Empty, Dialog, Search } from '../../shared/ui'
import { Dashboard } from './Dashboard'
import { canManageOwnerWorkspace } from './permissions'
import { StaffAlerts } from '../../shared/StaffAlerts'
import { announceHindi } from '../../shared/announcements'

const OwnerModule = lazy(() => import('./OwnerModule').then((module) => ({default:module.OwnerModule})))

const groups: { label: string; items: { label: string; path: string; icon: LucideIcon; roles?: string[] }[] }[] = [
  { label: 'Overview', items: [
    { label: 'Dashboard', path: '/owner', icon: LayoutDashboard },
  ] },
  { label: 'Café operations', items: [
    { label: 'Live orders', path: '/owner/orders', icon: ClipboardList, roles: ['waiter', 'cashier'] },
    { label: 'Tables & QR', path: '/owner/tables', icon: LayoutGrid, roles: ['waiter', 'cashier'] },
    { label: 'Service requests', path: '/owner/requests', icon: Bell, roles: ['waiter'] },
    { label: 'Pickup & delivery', path: '/owner/fulfillment', icon: Truck, roles: ['delivery','waiter','cashier'] },
    { label: 'Kitchen display', path: '/kitchen', icon: CookingPot },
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
    { label: 'Billing & expenses', path: '/owner/expenses', icon: Wallet, roles: ['accountant'] },
    { label: 'Cash register', path: '/owner/cash-register', icon: Receipt, roles: ['cashier'] },
    { label: 'Reports', path: '/owner/reports', icon: ChartNoAxesCombined, roles: ['accountant', 'accounting'] },
  ] },
  { label: 'Administration', items: [
    { label: 'Integrations', path: '/owner/integrations', icon: Plug },
    { label: 'Settings', path: '/owner/settings', icon: Settings },
  ] },
]
type Notice = { id:string; title:string; message:string; type:string; createdAt:string; readAt?:string|null }
function noticePath(notice:Notice) {
  if (notice.type.startsWith('service.')) return '/owner/requests'
  if (notice.type.startsWith('inventory.')) return '/owner/inventory'
  if (notice.type.startsWith('payment.')) return '/owner/expenses'
  if (notice.type.startsWith('order.')) return '/owner/orders'
  if (notice.type.startsWith('customer.')) return '/owner/customers'
  return null
}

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
  const [voiceAlerts, setVoiceAlerts] = useState(false)
  const [noticeFilter,setNoticeFilter] = useState('all')
  const [noticeError,setNoticeError] = useState('')
  const [noticeAction,{isLoading: changingNotice}] = useAction()
  const [filter, setFilter] = useState('')
  const canManage = canManageOwnerWorkspace(session.user.role)
  const nav = groups.map((group) => ({ ...group, items: group.items.filter((item) => canManage || item.roles?.includes(session.user.role)) }))
  const links = nav.flatMap((group) => group.items)
  const section = links.find((item) => item.path === location.pathname)?.label ?? 'Workspace'
  const canReadNotices = canManage || ['waiter','cashier'].includes(session.user.role)
  const canHandleAlerts = ['owner','manager','waiter','cashier','kitchen','chef','kitchen_staff'].includes(session.user.role)
  const feed = useRead<Notice[]>(canReadNotices ? '/owner/notifications?limit=75' : null)
  const notifications = feed.data?.filter((entry) => !entry.readAt).length ?? 0
  const visibleNotices = (feed.data ?? []).filter((entry) => noticeFilter==='all' || !entry.readAt)
  async function readNotice(id?:string) {
    setNoticeError('')
    try { await noticeAction({ path:id ? `/owner/notifications/${id}` : '/owner/notifications/read-all', method:id ? 'PATCH' : 'POST' }) }
    catch (error) { setNoticeError(errorText(error)) }
  }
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
          {canHandleAlerts && <Button variant="ghost" size="sm" aria-pressed={voiceAlerts} onClick={() => {
            if (!voiceAlerts && !announceHindi('आवाज़ चालू है')) { setNoticeError('Voice announcements are unavailable on this device.'); setShowNotices(true); return }
            setVoiceAlerts(!voiceAlerts)
          }}>{voiceAlerts ? 'Voice on' : 'Enable voice'}</Button>}
          <Button variant="secondary" size="sm" className="search-trigger" onClick={openSearch} aria-label="Search workspace"><SearchIcon size={15} /><span className="search-label">Search</span><kbd className="keyboard">Ctrl K</kbd></Button>
          {canReadNotices && <Button variant="ghost" size="icon" aria-label={`Notifications, ${notifications} unread`} className="notification-button" onClick={() => setShowNotices(true)}>
            <Bell size={18} />{notifications > 0 && <span className="notification-count">{notifications}</span>}
          </Button>}
        </div>
      </header>
      <main className="shell-content" id="main-content">
        <Suspense fallback={<div className="skeleton" role="status" aria-label="Loading module" />}><Routes>
          <Route index element={canManage ? <Dashboard cafe={session.cafe} /> : links[0] ? <OwnerModule module={links[0].path.split('/').at(-1)!} session={session} /> : <Empty title="No tools assigned">Ask your manager to check your account permissions.</Empty>} />
          <Route path=":module" element={<OwnerModule session={session} />} />
        </Routes></Suspense>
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
      <div className="module-toolbar">
        <div className="inline-actions"><Button variant={noticeFilter==='all' ? 'primary' : 'secondary'} size="sm" onClick={() => setNoticeFilter('all')}>All</Button>
          <Button variant={noticeFilter==='unread' ? 'primary' : 'secondary'} size="sm" onClick={() => setNoticeFilter('unread')}>Unread</Button></div>
        <Button size="sm" variant="secondary" disabled={!notifications || changingNotice} onClick={() => void readNotice()}>Mark all as read</Button>
      </div>
      {(noticeError || feed.isError) && <p className="form-error" role="alert">{noticeError || errorText(feed.error)}</p>}
      {visibleNotices.length ? <div className="notice-list">
        {visibleNotices.map((entry) => {
          const path=noticePath(entry)
          return <article className="notice" key={entry.id}><Bell size={17}/><div>
            <strong>{entry.title}</strong><small>{entry.message}</small><br/><small>{dateLabel(entry.createdAt)}</small>
            <div className="inline-actions">
              {!entry.readAt && <Button size="sm" variant="ghost" disabled={changingNotice} onClick={() => void readNotice(entry.id)}>Mark read</Button>}
              {path && links.some((link) => link.path===path) && <Button size="sm" variant="ghost" onClick={() => { void readNotice(entry.id);navigate(path);setShowNotices(false) }}>Open</Button>}
            </div>
          </div></article>
        })}
      </div> : <Empty title={feed.isFetching ? 'Loading notifications' : 'You’re caught up'}/>}
    </Dialog>
    {canHandleAlerts && <StaffAlerts sound={voiceAlerts} announceOrders />}
  </div>
}

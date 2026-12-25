export interface Cafe {
  id: string
  name: string
  slug: string
  description?: string
  logoUrl?: string
  currency: string
  timezone: string
  settings?: Record<string, unknown>
}

export interface Staff {
  id: string
  name: string
  email: string
  role: string
}

export interface StaffSession {
  user: Staff
  cafe: Cafe
}

export interface Table {
  id: string
  number: string | number
  name: string
  zone: string
  seats: number
  status: string
  qrToken?: string
  sessionId?: string
  openedAt?: string
  guests?: number
  billRequestedAt?: string
  balance?: number
}

export interface Category {
  id: string
  name: string
  sortOrder: number
  active: boolean
}

export interface MenuItem {
  id: string
  categoryId: string
  name: string
  description: string
  price: number
  imageUrl?: string
  dietary: string[]
  allergens: string[]
  prepMinutes: number
  featured: boolean
  available: boolean
  variants: { id: string; name: string; price: number }[]
  addons: { id: string; name: string; price: number }[]
}

export interface OrderItem {
  id: string
  menuItemId?: string
  imageUrl?: string | null
  name: string
  quantity: number
  unitPrice: number
  notes?: string
  customizations?: unknown
  completed?: boolean
}

export interface Order {
  id: string
  number: number | string
  source: string
  status: string
  subtotal: number
  tax: number
  discount: number
  total: number
  notes?: string
  createdAt: string
  updatedAt?: string
  tableName?: string
  tableNumber?: string
  customerName?: string
  items: OrderItem[]
  priority?: boolean
  estimateMinutes?: number
  rejectionReason?: string
}

export interface ServiceRequest {
  id: string
  type: string
  typeId: string
  tableName: string
  tableNumber?: string
  status: string
  notes?: string
  createdAt: string
}

export interface DashboardData {
  cafe: Cafe
  metrics: { revenue: number; orders: number; activeTables: number; customers: number; averageOrder: number; unpaidOrders: number }
  revenueTrend: { date: string; revenue: number; orders: number }[]
  topItems: { name: string; quantity: number; revenue: number; imageUrl?: string }[]
  tables: Table[]
  orders: Order[]
  requests: ServiceRequest[]
}

export function orderNumber(number: number | string) {
  const value = String(number)
  return value.startsWith('#') ? value : `#${value}`
}

export function dateLabel(value: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) {
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN', options)
}

export function timeLabel(value: string, timezone?: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: timezone })
}

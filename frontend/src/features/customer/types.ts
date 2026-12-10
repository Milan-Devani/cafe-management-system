export type MenuItem = {
  id: string
  categoryId: string
  name: string
  description: string
  price: number
  imageUrl?: string | null
  dietary?: string | string[] | null
  allergens?: string | string[] | null
  prepMinutes?: number | null
  featured?: boolean
  available: boolean
  variants: MenuOption[]
  addons: MenuOption[]
}
type MenuOption = { id: string; name: string; price: number }
type Cafe = {
  id: string
  slug: string
  name: string
  currency?: string
  description?: string | null
  logoUrl?: string | null
  heroUrl?: string | null
  welcomeMessage?: string | null
  emailRequired?: boolean
  taxBps?: number
  settings?: { emailRequired?: boolean; welcomeMessage?: string; address?: string; loyaltyEnabled?: boolean; pointValue?: number; takeawayEnabled?: boolean; deliveryEnabled?: boolean }
}
export type Table = { id: string; name?: string; label?: string; number?: string | number }
type Session = { id: string; status?: string; closedAt?: string | null; billRequestedAt?: string | null }
export type ServiceType = { id: string; name?: string; label?: string; active?: boolean }
export type Menu = {
  cafe: Cafe
  table: Table | null
  session: Session | null
  categories: { id: string; name: string }[]
  items: MenuItem[]
  serviceTypes: ServiceType[]
  demo: boolean
}
export type CartLine = { itemId: string; quantity: number; variantId?: string; addonIds: string[]; notes?: string; rewardId?: string }
export type OrderLine = { id: string; name: string; quantity: number; notes?: string; customizations?: string[] | string | Record<string, unknown> }
export type Order = { id: string; number: string | number; status: string; total: number; items: OrderLine[]; createdAt: string; rejectionReason?: string; estimateMinutes?: number }
type ServiceRequest = { id: string; typeId?: string; serviceTypeId?: string; name?: string; typeName?: string; type?: string; status: string }
export type CustomerProfile = { id?: string; name?: string; email?: string | null; phone?: string; points?: number; visits?: number; marketingConsent?: boolean }
type CustomerBill = { total?: number; subtotal?: number; tax?: number; discount?: number; due?: number; status?: string }
export type Reward = { id: string; name: string; menuItemId: string; itemName: string }
export type Loyalty = {
  points: number
  visits: number
  ledger: { id: string; points: number; reason: string; createdAt: string }[]
}
export type Dining = {
  orders: Order[]
  requests: ServiceRequest[]
  table?: Table | null
  session?: Session | null
  customer?: CustomerProfile
  bill?: CustomerBill | number | null
  serviceTypes?: ServiceType[]
  fulfillment?: { status: string; customerAddress?: string; postalCode?: string; pickupAt?: string; statusReason?: string }
}

export type OtpVerification = { token: string; customer: CustomerProfile; returning: boolean }

export type CheckoutContext = { qr: string } | { channel: 'takeaway' | 'delivery'; cafe: string }
type OrderPayload = CheckoutContext & { items: CartLine[]; notes?: string; idempotencyKey: string; redeemPoints?: number;
  fulfillment?: { address?: string; postalCode?: string; pickupAt?: string } }
export type Cart = { lines: CartLine[]; notes: string; redeemPoints?: number; attempt?: OrderPayload; address?: string; postalCode?: string; pickupAt?: string }

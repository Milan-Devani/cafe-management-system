import type { Order } from '../../shared/models'

export const lanes = [
  { value: 'new', label: 'New orders', action: 'Accept order', next: 'accepted', empty: 'Waiting for new orders' },
  { value: 'accepted', label: 'Accepted', action: 'Start preparing', next: 'preparing', empty: 'No accepted orders' },
  { value: 'preparing', label: 'Preparing', action: 'Mark as ready', next: 'ready', empty: 'Nothing in preparation' },
  { value: 'ready', label: 'Ready to serve', action: 'Mark as served', next: 'served', empty: 'Nothing ready to serve' },
  { value: 'history', label: 'Ticket history', action: '', next: '', empty: 'No matching tickets' },
]

export type Change = { status?: string; reason?: string; priority?: boolean; estimateMinutes?: number; itemId?: string; completed?: boolean }
export type Overlay = { order: Order; type: 'print' | 'reject' | 'estimate' } | null

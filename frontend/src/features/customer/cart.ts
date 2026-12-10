import type { Cart, Menu, MenuItem, CartLine } from './types'

export const emptyCart: Cart = { lines: [], notes: '' }

export function cartKey(qr: string | undefined, menu: Menu) {
  return ['cafe-cart', menu.cafe.id, qr || 'preview', menu.session?.id || 'browse'].join(':')
}

export function loadCart(key: string): Cart {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || 'null') as Cart | null
    return stored && Array.isArray(stored.lines) ? stored : emptyCart
  } catch {
    return emptyCart
  }
}

export function persistCart(key: string, cart: Cart) {
  try {
    localStorage.setItem(key, JSON.stringify(cart))
  } catch {
    // Checkout can still run when the browser blocks local storage.
  }
}

export function getOptionDetails(item: MenuItem, line: CartLine) {
  const variant = item.variants.find(({ id }) => id === line.variantId)
  const addons = item.addons.filter(({ id }) => line.addonIds.includes(id))
  return {
    unit: line.rewardId ? 0 : item.price + (variant?.price || 0) + addons.reduce((sum, addon) => sum + addon.price, 0),
    text: [line.rewardId && 'Complimentary', variant?.name, ...addons.map(addon => addon.name), line.notes].filter(Boolean).join(', '),
  }
}

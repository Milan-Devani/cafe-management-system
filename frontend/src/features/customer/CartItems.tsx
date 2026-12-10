import { money } from '../../shared/api/client'
import { Button } from '../../shared/ui'
import { getOptionDetails } from './cart'
import { Quantity } from './Quantity'
import type { Cart, MenuItem } from './types'

export function CartItems({ cart, itemsById, currency, onChange, onEdit }: {
  cart: Cart
  itemsById: ReadonlyMap<string, MenuItem>
  currency: string
  onChange: (cart: Cart) => void
  onEdit: (item: MenuItem, index: number) => void
}) {
  return cart.lines.map((line, index) => {
    const item = itemsById.get(line.itemId)
    const details = item && getOptionDetails(item, line)
    return (
      <div className="customer-cart-row" key={`${line.itemId}-${index}`}>
        <div>
          <strong>{item?.name || 'Unavailable item'}</strong>
          {details?.text && <p className="customer-micro">{details.text}</p>}
          <div className="customer-actions">
            {item?.available && !line.rewardId && <Button type="button" variant="ghost" size="sm" disabled={Boolean(cart.attempt)} onClick={() => onEdit(item, index)}>Edit</Button>}
            <Button type="button" variant="ghost" size="sm" disabled={Boolean(cart.attempt)} onClick={() => onChange({ ...cart, lines: cart.lines.filter((_, otherIndex) => index !== otherIndex) })}>Remove</Button>
          </div>
        </div>
        <div className="customer-rows customer-cart-price">
          <strong>{money((details?.unit || 0) * line.quantity, currency)}</strong>
          {!cart.attempt && !line.rewardId && <Quantity quantity={line.quantity} onChange={quantity => onChange({ ...cart, lines: cart.lines.map((entry, otherIndex) => index === otherIndex ? { ...entry, quantity } : entry) })} />}
        </div>
      </div>
    )
  })
}

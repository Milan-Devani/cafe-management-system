import { Minus, Plus } from 'lucide-react'
import { Button } from '../../shared/ui'

export function Quantity({ quantity, onChange, max = 20 }: { quantity: number; onChange: (quantity: number) => void; max?: number }) {
  return (
    <div className="customer-quantity">
      <Button type="button" variant="secondary" size="icon" aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => onChange(quantity - 1)}>
        <Minus size={15} />
      </Button>
      <output aria-live="polite">{quantity}</output>
      <Button type="button" variant="secondary" size="icon" aria-label="Increase quantity" disabled={quantity >= max} onClick={() => onChange(quantity + 1)}>
        <Plus size={15} />
      </Button>
    </div>
  )
}

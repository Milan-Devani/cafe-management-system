import { Utensils, Clock3, Plus } from 'lucide-react'
import { useState, useId } from 'react'
import type { MenuItem, CartLine } from './types'
import { Button, Dialog, Select } from '../../shared/ui'
import { getOptionDetails } from './cart'
import { money } from '../../shared/api/client'
import { Quantity } from './Quantity'

export function joinLabels(value: MenuItem['dietary']) {
  return Array.isArray(value) ? value.filter(Boolean).join(', ') : value || ''
}

export function ItemDialog({ item, initial, currency, onClose, onSave }: {
  item: MenuItem
  initial?: CartLine
  currency: string
  onClose: () => void
  onSave: (line: CartLine) => void
}) {
  const [selection, setSelection] = useState<CartLine>(initial || {
    itemId: item.id, quantity: 1, variantId: item.variants[0]?.id, addonIds: [], notes: '',
  })
  const id = useId()
  const details = getOptionDetails(item, selection)
  const allergens = joinLabels(item.allergens)
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }} title={item.name} description={item.description || undefined} className="customer-overlay">
      <form className="customer-form" onSubmit={event => { event.preventDefault(); onSave(selection) }}>
        {item.imageUrl && <img src={item.imageUrl} alt="" className="customer-dialog-photo" />}
        {allergens && <p className="customer-warning">Allergens: {allergens}</p>}
        {item.variants.length > 0 && (
          <div className="customer-field">
            <span id={id + '-option'}>Choose an option</span>
            <Select
              value={selection.variantId || ''}
              onValueChange={variantId => setSelection(current => ({ ...current, variantId }))}
              options={item.variants.map(variant => ({ value: variant.id, label: variant.price ? `${variant.name} (+${money(variant.price, currency)})` : variant.name }))}
              ariaLabel="Choose an option"
            />
          </div>
        )}
        {item.addons.length > 0 && (
          <fieldset className="customer-field">
            <legend>Extras</legend>
            {item.addons.map(addon => (
              <label className="customer-choice" key={addon.id}>
                <input
                  type="checkbox"
                  checked={selection.addonIds.includes(addon.id)}
                  onChange={event => {
                    const checked = event.target.checked
                    setSelection(current => ({
                      ...current,
                      addonIds: checked ? [...current.addonIds, addon.id] : current.addonIds.filter(value => value !== addon.id),
                    }))
                  }}
                />
                <span>{addon.name}</span>
                {addon.price > 0 && <small>+{money(addon.price, currency)}</small>}
              </label>
            ))}
          </fieldset>
        )}
        <label className="customer-field">
          Special instructions
          <textarea className="customer-input" rows={2} maxLength={250} value={selection.notes || ''} onChange={event => setSelection(current => ({ ...current, notes: event.target.value }))} placeholder="For example, leave out the onions" />
        </label>
        <div className="customer-customer-actions">
          <Quantity quantity={selection.quantity} onChange={quantity => setSelection(current => ({ ...current, quantity }))} />
          <Button type="submit">{initial ? 'Save changes' : 'Add to order'}<span>{money(details.unit * selection.quantity, currency)}</span></Button>
        </div>
      </form>
    </Dialog>
  )
}

export function Product({ item, currency, onSelect }: { item: MenuItem; currency: string; onSelect: () => void }) {
  const dietary = joinLabels(item.dietary)
  return (
    <article className="customer-product">
      {item.imageUrl ? <img className="customer-product-image" src={item.imageUrl} alt="" loading="lazy" decoding="async" />
        : <div className="customer-product-image" aria-hidden="true"><Utensils size={24} /></div>}
      <div className="customer-product-content">
        <h3>{item.name}</h3>
        <p>{item.description}</p>
        {(dietary || item.prepMinutes) && (
          <div className="customer-product-meta">
            {dietary && <span>{dietary}</span>}
            {Boolean(item.prepMinutes) && <span><Clock3 size={13} /> {item.prepMinutes} min</span>}
          </div>
        )}
        <div className="customer-product-footer">
          <strong>{money(item.price, currency)}</strong>
          <Button type="button" size="sm" variant="secondary" disabled={!item.available} onClick={onSelect} aria-label={item.available ? `Add ${item.name}` : `${item.name} is sold out`}>
            {item.available ? <><Plus size={15} /> Add</> : 'Sold out'}
          </Button>
        </div>
      </div>
    </article>
  )
}

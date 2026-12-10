import { useState } from 'react'
import { type RecordConfig, type RecordRow, RecordCollection } from '../records/RecordCollection'
import type { Cafe, MenuItem } from '../../../shared/models'
import { useRead } from '../../../shared/api/client'
import { SwitchTabs } from '../OwnerControls'
import { InventoryOperations } from './InventoryOperations'

const ingredients: RecordConfig = { path: 'inventory', noun: 'ingredient', create: 'Add ingredient', fields: [
  { key: 'name', label: 'Ingredient name', required: true }, { key: 'unit', label: 'Unit of measure', required: true },
  { key: 'stock', label: 'Current stock', kind: 'number', step: .001, initial: 0 }, { key: 'minimumStock', label: 'Low-stock threshold', kind: 'number', step: .001, initial: 0 },
  { key: 'unitCost', label: 'Cost per unit', kind: 'money', initial: 0 },
], columns: [{ key: 'name', label: 'Ingredient' }, { key: 'stock', label: 'In stock' }, { key: 'unit', label: 'Unit' }, { key: 'minimumStock', label: 'Low-stock threshold' }, { key: 'unitCost', label: 'Cost per unit', kind: 'money' }] }

export function Inventory({ cafe }: { cafe: Cafe }) {
  const [view, setView] = useState('inventory')
  const products = useRead<MenuItem[]>(view === 'recipes' ? '/owner/menu?limit=100' : null)
  const stocks = useRead<RecordRow[]>(view === 'recipes' ? '/owner/inventory?limit=100' : null)
  const menuOptions = (products.data ?? []).map((item): [string,string] => [item.id, item.name])
  const stockOptions = (stocks.data ?? []).map((item): [string,string] => [item.id, String(item.name)])
  const recipes: RecordConfig = { path: 'recipes', noun: 'recipe ingredient', create: 'Add recipe ingredient', fields: [
    { key: 'menuItemId', label: 'Menu item', kind: 'select', options: menuOptions, required: true },
    { key: 'inventoryItemId', label: 'Ingredient', kind: 'select', options: stockOptions, required: true },
    { key: 'quantity', label: 'Quantity used per item', kind: 'number', min: .001, step: .001, required: true },
  ], columns: [{ key: 'menuItemId', label: 'Menu item', values: menuOptions }, { key: 'inventoryItemId', label: 'Ingredient', values: stockOptions }, { key: 'quantity', label: 'Quantity used' }] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['inventory','Ingredients'],['recipes','Recipe ingredients'],['suppliers','Suppliers'],
    ['purchases','Purchase orders'],['batches','Stock batches'],['movements','Movements'],['forecast','Forecast']]} />
    {['inventory','recipes'].includes(view) ? <RecordCollection key={view} config={view === 'inventory' ? ingredients : recipes} cafe={cafe} />
      : <InventoryOperations key={view} view={view} cafe={cafe}/>}</>
}

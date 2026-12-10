import { useState } from 'react'
import { type RecordConfig, RecordCollection } from '../records/RecordCollection'
import type { Cafe, Category } from '../../../shared/models'
import { useRead } from '../../../shared/api/client'
import { SwitchTabs } from '../OwnerControls'

const categories: RecordConfig = { path: 'categories', noun: 'category', create: 'Add category', archive: true, fields: [
  { key: 'name', label: 'Category name', required: true }, { key: 'sortOrder', label: 'Display order', kind: 'number', initial: 0 }, { key: 'active', label: 'Visible to guests', kind: 'boolean', initial: true },
], columns: [{ key: 'name', label: 'Category' }, { key: 'sortOrder', label: 'Display order' }, { key: 'active', label: 'Status', kind: 'status' }] }

export function MenuManager({ cafe }: { cafe: Cafe }) {
  const [view, setView] = useState('menu')
  const categoriesQuery = useRead<Category[]>('/owner/categories?limit=100')
  const options = (categoriesQuery.data ?? []).map((category): [string,string] => [category.id, category.name])
  const config: RecordConfig = { path: 'menu', noun: 'menu item', create: 'Add food item', archive: true, duplicate: true, filter: { field: 'categoryId', label: 'All categories', options }, fields: [
    { key: 'name', label: 'Item name', required: true }, { key: 'categoryId', label: 'Category', kind: 'select', options, required: true },
    { key: 'description', label: 'Menu description', kind: 'textarea' }, { key: 'price', label: 'Price', kind: 'money', required: true },
    { key: 'imageUrl', label: 'Photo URL', kind: 'url' }, { key: 'prepMinutes', label: 'Preparation (minutes)', kind: 'number', initial: 12, min: 1 },
    { key: 'dietary', label: 'Dietary labels, separated by commas', kind: 'list' }, { key: 'allergens', label: 'Allergens, separated by commas', kind: 'list' },
    { key: 'available', label: 'Available to order', kind: 'boolean', initial: true }, { key: 'featured', label: 'Featured on guest menu', kind: 'boolean', initial: false },
    { key: 'variants', label: 'Variants', kind: 'options' }, { key: 'addons', label: 'Add-ons', kind: 'options' },
  ], columns: [
    { key: 'name', label: 'Menu item', kind: 'image' }, { key: 'categoryId', label: 'Category', values: options }, { key: 'price', label: 'Price', kind: 'money' }, { key: 'available', label: 'Availability', kind: 'status' },
  ] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['menu','Menu items'],['categories','Categories']]} />{view === 'menu' ? <RecordCollection key="menu" cafe={cafe} config={config} /> : <RecordCollection key="category" cafe={cafe} config={categories} />}</>
}

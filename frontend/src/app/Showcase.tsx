import { useState } from 'react'
import { Coffee } from 'lucide-react'
import { Button, Spinner, Field, Search, Select, ActionMenu, Tooltip, Status, Empty, Dialog } from '../shared/ui'

export default function Showcase() {
  const [selected, setSelected] = useState('coffee')
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  return <main className="shell-content">
    <div className="page-heading"><div><h1>Component showcase</h1><p>Development preview of the shared controls.</p></div></div>
    <div className="panel editing-panel form-stack">
      <div className="page-actions"><Button>Primary</Button><Button variant="secondary">Secondary</Button><Button variant="ghost">Ghost</Button><Button variant="destructive">Remove</Button><Button disabled>Disabled</Button><Button><Spinner /> Loading</Button></div>
      <div className="form-grid"><Field label="Text input"><input placeholder="Item name" /></Field><Field label="Amount"><input type="number" placeholder="0" /></Field><Search value={query} onChange={setQuery} /><Select value={selected} onValueChange={setSelected} options={[{ value: 'coffee', label: 'Coffee' }, { value: 'tea', label: 'Tea' }, { value: 'disabled', label: 'Unavailable option', disabled: true }]} /></div>
      <div className="page-actions">
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
        <ActionMenu trigger={<Button variant="secondary">Actions</Button>} items={[{ label: 'Open dialog', action: () => setOpen(true) }]} />
        <Tooltip label="Coffee menu"><Button size="icon" variant="ghost" aria-label="Coffee menu"><Coffee size={18} /></Button></Tooltip>
        {['available', 'occupied', 'requested', 'preparing', 'ready', 'cancelled'].map((value) => <Status value={value} key={value} />)}
      </div>
      <div className="skeleton" /><Empty title="An empty list">Results appear here as they arrive.</Empty>
    </div>
    <Dialog open={open} onOpenChange={setOpen} title="Preview dialog" description="This dialog uses the same keyboard behavior across every portal.">
      <Field label="Nested menu"><Select ariaLabel="Nested menu" value={selected} onValueChange={setSelected} options={[{ value: 'coffee', label: 'Coffee' }, { value: 'tea', label: 'Tea' }]} /></Field>
      <div className="dialog-actions"><Button variant="secondary" onClick={() => setOpen(false)}>Close preview</Button></div>
    </Dialog>
  </main>
}

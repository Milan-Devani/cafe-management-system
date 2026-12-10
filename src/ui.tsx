import { forwardRef, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react'
import { Dialog as PrimitiveDialog, DropdownMenu, Select as PrimitiveSelect, Slot, Tooltip as PrimitiveTooltip } from 'radix-ui'
import { Check, ChevronDown, ChevronUp, Inbox, LoaderCircle, Search as SearchIcon, X } from 'lucide-react'

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive'
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'icon'; asChild?: boolean }
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'primary', size = 'md', asChild, className = '', type, ...props }, ref) {
  const Component = asChild ? Slot.Root : 'button'
  return <Component ref={ref} type={asChild ? undefined : type || 'button'} className={`button button-${variant} button-${size} ${className}`} {...props} />
})

export function Select({ value, onValueChange, options, placeholder = 'Select an option', ariaLabel, className = '', disabled }: {
  value: string
  onValueChange: (value: string) => void
  options: { value: string; label: string; disabled?: boolean }[]
  placeholder?: string
  ariaLabel?: string
  className?: string
  disabled?: boolean
}) {
  return <PrimitiveSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
    <PrimitiveSelect.Trigger aria-label={ariaLabel || placeholder} className={`select-trigger ${className}`}>
      <PrimitiveSelect.Value placeholder={placeholder} /><PrimitiveSelect.Icon asChild><ChevronDown size={15} /></PrimitiveSelect.Icon>
    </PrimitiveSelect.Trigger>
    <PrimitiveSelect.Portal>
      <PrimitiveSelect.Content position="popper" sideOffset={5} align="end" className="select-content">
        <PrimitiveSelect.ScrollUpButton className="select-scroll"><ChevronUp size={15} /></PrimitiveSelect.ScrollUpButton>
        <PrimitiveSelect.Viewport>
          {options.length ? options.map((option) => <PrimitiveSelect.Item key={option.value} value={option.value} disabled={option.disabled} className="select-item">
            <PrimitiveSelect.ItemText>{option.label}</PrimitiveSelect.ItemText><PrimitiveSelect.ItemIndicator><Check size={15} /></PrimitiveSelect.ItemIndicator>
          </PrimitiveSelect.Item>) : <div className="select-item">No options</div>}
        </PrimitiveSelect.Viewport>
        <PrimitiveSelect.ScrollDownButton className="select-scroll"><ChevronDown size={15} /></PrimitiveSelect.ScrollDownButton>
      </PrimitiveSelect.Content>
    </PrimitiveSelect.Portal>
  </PrimitiveSelect.Root>
}

export function Dialog({ open, onOpenChange, title, description, children, className = '' }: {
  open: boolean
  onOpenChange: (value: boolean) => void
  title: string
  description?: string
  children: ReactNode
  className?: string
}) {
  return <PrimitiveDialog.Root open={open} onOpenChange={onOpenChange}>
    <PrimitiveDialog.Portal>
      <PrimitiveDialog.Overlay className="dialog-overlay" />
      <PrimitiveDialog.Content className={`dialog-content ${className}`} {...(!description ? { 'aria-describedby': undefined } : {})}>
        <div className="dialog-head">
          <PrimitiveDialog.Title>{title}</PrimitiveDialog.Title>
          <PrimitiveDialog.Close asChild><Button variant="ghost" size="icon" aria-label="Close"><X size={19} /></Button></PrimitiveDialog.Close>
        </div>
        {description && <PrimitiveDialog.Description className="dialog-description">{description}</PrimitiveDialog.Description>}
        {children}
      </PrimitiveDialog.Content>
    </PrimitiveDialog.Portal>
  </PrimitiveDialog.Root>
}

export function ActionMenu({ trigger, items }: { trigger: ReactNode; items: { label: string; icon?: ReactNode; action: () => void; danger?: boolean }[] }) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={7} className="select-content action-content">
        {items.map((item) => <DropdownMenu.Item className={`select-item action-item ${item.danger ? 'text-danger' : ''}`} key={item.label} onSelect={item.action}>{item.icon}{item.label}</DropdownMenu.Item>)}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>
}

const statusLabels: Record<string, string> = { new: 'New order', preparing: 'Preparing', in_progress: 'In progress', dine_in: 'Dine-in', pos: 'Counter', acknowledged: 'Acknowledged', paid: 'Paid' }
export function statusText(value: string) {
  return statusLabels[value] || (value ? value[0].toUpperCase() + value.slice(1).replaceAll('_', ' ') : 'Unknown')
}

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value}`}>{statusText(value)}</span>
}

export function Empty({ title, children, icon = <Inbox size={22} /> }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="empty"><span className="empty-icon">{icon}</span><strong>{title}</strong>{children && <div>{children}</div>}</div>
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status"><LoaderCircle size={19} /><span className="sr-only">{label}</span></span>
}

export function Search({ value, onChange, placeholder = 'Search', inputRef }: { value: string; onChange: (value: string) => void; placeholder?: string; inputRef?: Ref<HTMLInputElement> }) {
  return <label className="search"><SearchIcon size={16} aria-hidden="true" /><input type="search" ref={inputRef} aria-label={placeholder} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} /></label>
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return <PrimitiveTooltip.Provider delayDuration={350}><PrimitiveTooltip.Root>
    <PrimitiveTooltip.Trigger asChild>{children}</PrimitiveTooltip.Trigger>
    <PrimitiveTooltip.Portal><PrimitiveTooltip.Content sideOffset={5} className="tooltip">{label}</PrimitiveTooltip.Content></PrimitiveTooltip.Portal>
  </PrimitiveTooltip.Root></PrimitiveTooltip.Provider>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}

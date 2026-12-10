import { type ButtonHTMLAttributes, forwardRef, type Ref, type ReactNode } from 'react'
import { Slot, Select as PrimitiveSelect } from 'radix-ui'
import { ChevronDown, ChevronUp, Check, Search as SearchIcon } from 'lucide-react'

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

export function Search({ value, onChange, placeholder = 'Search', inputRef }: { value: string; onChange: (value: string) => void; placeholder?: string; inputRef?: Ref<HTMLInputElement> }) {
  return <label className="search"><SearchIcon size={16} aria-hidden="true" /><input type="search" ref={inputRef} aria-label={placeholder} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} /></label>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}

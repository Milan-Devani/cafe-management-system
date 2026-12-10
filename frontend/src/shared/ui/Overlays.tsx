import type { ReactNode } from 'react'
import { Dialog as PrimitiveDialog, DropdownMenu, Tooltip as PrimitiveTooltip } from 'radix-ui'
import { X } from 'lucide-react'
import { Button } from './Controls'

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

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return <PrimitiveTooltip.Provider delayDuration={350}><PrimitiveTooltip.Root>
    <PrimitiveTooltip.Trigger asChild>{children}</PrimitiveTooltip.Trigger>
    <PrimitiveTooltip.Portal><PrimitiveTooltip.Content sideOffset={5} className="tooltip">{label}</PrimitiveTooltip.Content></PrimitiveTooltip.Portal>
  </PrimitiveTooltip.Root></PrimitiveTooltip.Provider>
}

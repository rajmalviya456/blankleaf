import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useState, type ReactNode } from 'react'
import { getStore } from '../../store/store'
import { useBackStackEntry } from '../phone/useBackStackEntry'
import { newFromTemplate, TEMPLATES } from './templates'

/** A menu of note templates; `onPicked` runs after the new note opens. */
export function TemplateMenu({
  className,
  children,
  onPicked,
}: {
  className: string
  children: ReactNode
  onPicked?(): void
}) {
  // On a phone, Back closes the menu, not the tabs sheet under it, as Escape does.
  const [open, setOpen] = useState(false)
  useBackStackEntry(open, () => setOpen(false))
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger
        aria-label="New from template"
        title="New from template"
        className={className}
      >
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-44 overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          <DropdownMenu.Label className="px-2 py-1 text-ui-11 text-fg-faint">
            New from template
          </DropdownMenu.Label>
          {TEMPLATES.map((t) => (
            <DropdownMenu.Item
              key={t.id}
              onSelect={() => {
                newFromTemplate(getStore(), t.id)
                onPicked?.()
              }}
              className="flex cursor-default select-none items-center rounded px-2 py-1.5 text-ui-12.5 text-fg outline-none data-[highlighted]:bg-accent-soft max-sm:min-h-11 max-sm:text-ui-15"
            >
              {t.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

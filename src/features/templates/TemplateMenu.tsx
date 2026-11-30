import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef, useState, type ReactNode } from 'react'
import { getStore } from '../../store/store'
import { viewForNote } from '../editor/activeView'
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
  // The note just made from a template, until the menu has closed.
  const picked = useRef<string | null>(null)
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
          // Into the new note at its end, ready to type, as New note does: not back to the
          // button. An editor not there yet takes the focus itself as it opens.
          onCloseAutoFocus={(e) => {
            const id = picked.current
            picked.current = null
            if (!id) return
            e.preventDefault()
            viewForNote(id)?.focus()
          }}
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-44 overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          <DropdownMenu.Label className="px-2 py-1 text-ui-11 text-fg-faint">
            New from template
          </DropdownMenu.Label>
          {TEMPLATES.map((t) => (
            <DropdownMenu.Item
              key={t.id}
              onSelect={() => {
                picked.current = newFromTemplate(getStore(), t.id)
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

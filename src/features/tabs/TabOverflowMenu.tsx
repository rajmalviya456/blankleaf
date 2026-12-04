import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Pin } from 'lucide-react'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { getStore } from '../../store/store'

/** "⌄" menu listing every open tab — useful when the strip overflows. */
export function TabOverflowMenu({ tabs, activeId }: { tabs: Note[]; activeId: string | null }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="All open tabs"
        title="All open tabs"
        className="grid size-7 place-items-center rounded-md text-fg-muted outline-none hover:bg-bg-hover hover:text-fg"
      >
        <ChevronDown size={15} strokeWidth={1.75} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 max-h-[min(60vh,var(--radix-dropdown-menu-content-available-height))] min-w-56 overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          {/* The current tab is the checked one: a tick shows it, not only its colour. */}
          <DropdownMenu.RadioGroup value={activeId ?? ''}>
            {tabs.map((n) => (
              <DropdownMenu.RadioItem
                key={n.id}
                value={n.id}
                onSelect={() => getStore().getState().setActive(n.id)}
                className={[
                  'flex cursor-default select-none items-center gap-2 rounded py-1.5 pl-1.5 pr-2 text-ui-12.5 outline-none data-[highlighted]:bg-accent-soft',
                  n.id === activeId ? 'text-accent' : 'text-fg',
                ].join(' ')}
              >
                <span className="grid w-3 shrink-0 place-items-center">
                  <DropdownMenu.ItemIndicator>
                    <Check size={12} strokeWidth={2.25} />
                  </DropdownMenu.ItemIndicator>
                </span>
                {n.pinned && <Pin aria-label="Pinned" size={11} className="shrink-0 text-warn" />}
                <span dir="auto" className="truncate">
                  {displayTitle(n)}
                </span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

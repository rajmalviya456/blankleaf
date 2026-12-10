import { FileText, Info, Search, Trash2 } from 'lucide-react'
import type { SidePanel } from '../../domain/types'
import { getStore, useAppStore, type AppState } from '../../store/store'
import { peekEnter, peekLeave } from './sidebarPeek'

const ITEMS = [
  { id: 'notes', label: 'Notes', Icon: FileText },
  { id: 'search', label: 'Search', Icon: Search },
  { id: 'trash', label: 'Trash', Icon: Trash2 },
] as const

/** Whether any note is in Trash, worked out once per change to the notes (not as the cursor moves). */
const trashed = new WeakMap<AppState['notes'], boolean>()
function anyTrashed(notes: AppState['notes']): boolean {
  let found = trashed.get(notes)
  if (found === undefined) {
    found = false
    for (const id in notes)
      if (notes[id].deletedAt !== null) {
        found = true
        break
      }
    trashed.set(notes, found)
  }
  return found
}

/**
 * Slim icon rail. Clicking the active item closes the panel. With the panel hidden, the mouse
 * resting on an item shows its panel for a moment (sidebarPeek); a click pins it.
 */
export function Rail() {
  const { open, panel } = useAppStore((s) => s.session.sidebar)
  const hasTrash = useAppStore((s) => anyTrashed(s.notes))

  const toggle = (id: SidePanel) => {
    const s = getStore().getState()
    if (open && panel === id) s.setSidebar({ open: false })
    else s.setSidebar({ open: true, panel: id })
  }

  return (
    <nav
      aria-label="Sidebar"
      className="flex w-10 shrink-0 flex-col items-center gap-1 border-r border-border bg-bg-sunken pt-2"
    >
      {ITEMS.map(({ id, label, Icon }) => {
        const active = open && panel === id
        return (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onClick={() => toggle(id)}
            onPointerEnter={(e) => peekEnter(id, e.pointerType)}
            onPointerLeave={peekLeave}
            className={[
              'relative grid size-8 place-items-center rounded-md',
              active
                ? 'bg-accent-soft text-accent ring-1 ring-accent'
                : 'text-fg-muted hover:bg-bg-hover hover:text-fg',
            ].join(' ')}
          >
            <Icon size={16} strokeWidth={1.75} />
            {id === 'trash' && hasTrash && (
              <span
                aria-hidden
                className="absolute right-1 top-1 size-1.5 rounded-full bg-fg-faint forced-color-adjust-none forced-colors:bg-current"
              />
            )}
          </button>
        )
      })}
      <button
        type="button"
        aria-label="About Blankleaf"
        title="About Blankleaf"
        onClick={() => getStore().getState().setUi({ aboutOpen: true })}
        className="mb-2 mt-auto grid size-8 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
      >
        <Info size={16} strokeWidth={1.75} />
      </button>
    </nav>
  )
}

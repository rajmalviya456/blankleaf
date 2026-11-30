import { useEffect, useRef } from 'react'
import { getActiveView } from '../../features/editor/activeView'
import { DropStaleTagFilter, NotesList } from '../../features/sidebar/NotesList'
import { SearchPanel } from '../../features/sidebar/SearchPanel'
import { TrashPanel } from '../../features/sidebar/TrashPanel'
import { getStore, useAppStore } from '../../store/store'

/** Collapsible panel opened from the rail: notes, search or trash. */
export function SidePanel() {
  const { open, panel } = useAppStore((s) => s.session.sidebar)
  const aside = useRef<HTMLElement>(null)
  // Closed from inside (Ctrl/⌘ B on a note row), the panel would take focus with it: the cursor
  // goes back into the note instead. Checked as it closes, while the panel is still there.
  useEffect(
    () =>
      getStore().subscribe((s, prev) => {
        if (!prev.session.sidebar.open || s.session.sidebar.open) return
        if (aside.current?.contains(document.activeElement)) getActiveView()?.focus()
      }),
    [],
  )
  return (
    <>
      {/* Tags can change while the notes list isn't showing. */}
      <DropStaleTagFilter />
      {open && (
        <aside
          ref={aside}
          aria-label="Side panel"
          className="flex w-64 shrink-0 flex-col border-r border-border bg-bg-elev"
        >
          {panel === 'notes' && <NotesList />}
          {panel === 'search' && <SearchPanel />}
          {panel === 'trash' && <TrashPanel />}
        </aside>
      )}
    </>
  )
}

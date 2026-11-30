import { Component, Suspense, useEffect, useRef, type ComponentType } from 'react'
import { getActiveView } from '../../features/editor/activeView'
import { NotesList } from '../../features/sidebar/NotesList'
import { getStore, useAppStore } from '../../store/store'
import { CodeLoadError, couldntOpen, failedTry, lazyCode, type LazyCode } from '../lazyCode'

/** Given to a panel as it appears: what had the focus when it was asked for. */
type PanelProps = { opener: Element | null }

// Search and Trash load the first time they're shown: most visits only use the notes list.
const Search = lazyCode<PanelProps>(() =>
  import('../../features/sidebar/SearchPanel').then((m) => m.SearchPanel),
)
// Trash takes the focus only when Show Trash asks, from wherever it is: no use for the opener.
const Trash = lazyCode<PanelProps>(() =>
  import('../../features/sidebar/TrashPanel').then(
    (m) => m.TrashPanel as ComponentType<PanelProps>,
  ),
)

/** A panel, once its code is here. If it doesn't download: back to the notes, and why. */
class PanelLoader extends Component<
  { code: LazyCode<PanelProps>; name: string },
  { failed: boolean }
> {
  state = { failed: false }
  // Read as it's asked for: by the time its code is here, the focus may have moved on.
  private readonly opener = document.activeElement

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    getStore().getState().setSidebar({ panel: 'notes' })
    // Show Trash asked for the focus there: no Trash now, so nothing should take it later.
    getStore().getState().setUi({ focusTrash: false })
    if (!(error instanceof CodeLoadError)) {
      console.error(`Blankleaf: ${this.props.name} stopped working`, error)
      return
    }
    console.error(`Blankleaf: ${this.props.name} didn’t download`, error.cause)
    couldntOpen(this.props.code, this.props.name, failedTry(this.props.code))
  }

  render() {
    if (this.state.failed) return null
    const { Code } = this.props.code
    return (
      <Suspense fallback={null}>
        <Code opener={this.opener} />
      </Suspense>
    )
  }
}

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
  if (!open) return null
  return (
    <aside
      ref={aside}
      aria-label="Side panel"
      className="flex w-64 shrink-0 flex-col border-r border-border bg-bg-elev"
    >
      {panel === 'notes' && <NotesList />}
      {panel === 'search' && <PanelLoader key="search" code={Search} name="Search" />}
      {panel === 'trash' && <PanelLoader key="trash" code={Trash} name="Trash" />}
    </aside>
  )
}

import { Search, X } from 'lucide-react'
import { composing } from '../../lib/ime'
import {
  startTransition,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { getStore, useAppStore } from '../../store/store'
import { PanelHeader } from './panelParts'
import { rowClass } from './rowClass'
import { MAX_COUNT, searchAll, type SearchResult } from './search'

/** "3", or "9999+" where counting stopped, as Find in a note shows it. */
const shownCount = (count: number) => (count >= MAX_COUNT ? `${MAX_COUNT}+` : `${count}`)
const matches = (count: number) => `${shownCount(count)} ${count === 1 ? 'match' : 'matches'}`

function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: React.ReactNode[] = []
  let last = 0
  ranges.forEach(([from, to], i) => {
    if (from > last) parts.push(text.slice(last, from))
    parts.push(
      <mark key={i} className="rounded-sm bg-accent-soft px-px text-fg">
        {text.slice(from, to)}
      </mark>,
    )
    last = to
  })
  parts.push(text.slice(last))
  return <>{parts}</>
}

/** How long typing in a note must pause before the results showing are searched for again. */
const PAUSE_MS = 300

/**
 * The notes as the search reads them. Typed in, a note is searched again once typing pauses,
 * not at each keystroke; a new search reads them as they are.
 */
function useNotesAfterPause() {
  const [notes, setNotes] = useState(() => getStore().getState().notes)
  useEffect(() => {
    const store = getStore()
    let wait: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      clearTimeout(wait)
      startTransition(() => setNotes(store.getState().notes))
    }
    const stop = store.subscribe((s, prev) => {
      if (s.ui.searchQuery !== prev.ui.searchQuery) return read()
      if (s.notes === prev.notes) return
      clearTimeout(wait)
      wait = setTimeout(read, PAUSE_MS)
    })
    return () => {
      stop()
      clearTimeout(wait)
    }
  }, [])
  return notes
}

/**
 * Search across all notes. `onOpened` runs after a result is opened (phone Library closes).
 * `opener` had the focus as the laptop side panel was asked for Search (see the focus below).
 */
export function SearchPanel({
  onOpened,
  opener,
}: { onOpened?: () => void; opener?: Element | null } = {}) {
  // Kept in the store: closing the panel or the phone Library doesn't lose the search.
  const query = useAppStore((s) => s.ui.searchQuery)
  const setQuery = (searchQuery: string) => getStore().getState().setUi({ searchQuery })
  const deferred = useDeferredValue(query)
  const notes = useNotesAfterPause()
  const { results, total } = useMemo(
    () => searchAll(Object.values(notes), deferred),
    [notes, deferred],
  )
  const input = useRef<HTMLInputElement>(null)
  const ids = useId()

  // Search all notes counts up each time it asks for the box: the count as the panel appeared.
  const focusSearch = useAppStore((s) => s.ui.focusSearch)
  const appeared = useRef(focusSearch)
  useEffect(() => {
    // The box takes the focus, ready to type, as it appears and each time Search all notes asks.
    // In the laptop side panel it appears once its code is here, a moment after it was asked
    // for: focus that moved on meanwhile stays put (the note takes the cursor as the app opens
    // with Search showing). What asked may be gone by then (the palette): nothing to keep.
    const movedOn = opener?.isConnected && document.activeElement !== opener
    if (focusSearch === appeared.current && movedOn) return
    input.current?.focus()
    input.current?.select()
  }, [focusSearch, opener])

  const open = (r: SearchResult) => {
    const s = getStore().getState()
    s.openNote(r.id)
    if (r.firstMatch >= 0) s.reveal(r.id, r.firstMatch, r.firstMatchEnd)
    onOpened?.()
  }

  return (
    <>
      <PanelHeader title="Search" count={deferred.trim() ? total : undefined} />
      <div className="px-2 pb-2">
        <label className="flex h-8 items-center gap-2 rounded-md border border-border-field bg-bg pl-2 pr-1 transition-colors focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-12 max-sm:pr-0.5">
          <Search size={13} className="shrink-0 text-fg-faint" />
          <input
            ref={input}
            type="search"
            dir="auto"
            aria-label="Search all notes"
            // With text in it, Escape clears the search, and the phone Library stays open.
            data-own-escape={query ? '' : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0] && !composing(e)) open(results[0])
              // Not an Escape that only cancels Japanese or Chinese input.
              if (e.key === 'Escape' && query && !composing(e)) {
                e.preventDefault()
                setQuery('')
              }
            }}
            placeholder="Search all notes"
            className="h-full min-w-0 flex-1 bg-transparent text-ui-12.5 text-fg outline-none placeholder:text-fg-faint"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear (Esc)"
              onClick={() => {
                setQuery('')
                input.current?.focus()
              }}
              className="grid size-5 shrink-0 place-items-center rounded text-fg-faint hover:bg-bg-hover hover:text-fg max-sm:size-11"
            >
              <X size={12} strokeWidth={2} />
            </button>
          )}
        </label>
      </div>
      {/* Screen readers hear how a search went without leaving the search box. */}
      <p role="status" className="sr-only">
        {deferred.trim()
          ? total
            ? `${total} ${total === 1 ? 'note' : 'notes'} found`
            : 'No notes found'
          : ''}
      </p>
      <ul aria-label="Search results" className="flex-1 overflow-y-auto px-1.5 pb-2">
        {results.map((r) => (
          <li key={r.id}>
            {/* Named "Budget, 3 matches"; the text around the match is read after the name. */}
            <button
              type="button"
              onClick={() => open(r)}
              aria-label={r.count > 0 ? `${r.title}, ${matches(r.count)}` : r.title}
              aria-describedby={r.snippet ? `${ids}-${r.id}` : undefined}
              className={rowClass(false)}
            >
              <span className="flex items-center gap-2">
                <span dir="auto" title={r.title} className="min-w-0 flex-1 truncate text-fg">
                  {r.title}
                </span>
                {r.count > 0 && (
                  <span
                    title={`${matches(r.count)} in this note`}
                    className="shrink-0 text-ui-10.5 tabular-nums text-fg-faint"
                  >
                    {shownCount(r.count)}
                  </span>
                )}
              </span>
              {r.snippet && (
                <span
                  id={`${ids}-${r.id}`}
                  dir="auto"
                  className="line-clamp-2 text-ui-11.5 leading-snug text-fg-muted"
                >
                  <Highlighted text={r.snippet} ranges={r.matchRanges} />
                </span>
              )}
            </button>
          </li>
        ))}
        {total > results.length && (
          <li className="px-2 py-3 text-center text-ui-11.5 text-fg-faint">
            Showing the first {results.length} of {total}. Add a word to narrow it down.
          </li>
        )}
        {deferred.trim() && results.length === 0 && (
          <li className="px-2 py-6 text-center text-ui-12 text-fg-faint">No matches.</li>
        )}
      </ul>
    </>
  )
}

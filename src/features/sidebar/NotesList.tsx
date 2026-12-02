import { LockKeyhole, Pin, Plus, Trash2 } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { COMMANDS } from '../../commands/registry'
import { noteHasTag, sameTag, tagCounts } from '../../domain/tags'
import { useShallow } from 'zustand/react/shallow'
import { lastEdited } from '../../domain/edited'
import { clip, hasWords, shownLines } from '../../domain/plainText'
import { displayTitle, titleText } from '../../domain/title'
import type { Note, NotesSort } from '../../domain/types'
import { relativeTime } from '../../lib/relativeTime'
import { useNow } from '../../lib/useNow'
import { useScrollEdges } from '../../lib/useScrollEdges'
import { liveNotesSorted } from '../../store/selectors'
import { getStore, useAppStore, type AppState } from '../../store/store'
import { PanelHeader } from './panelParts'
import { rowClass } from './rowClass'
import { useIsTouch } from '../../lib/media'
import { keepFocusOnTab } from '../editor/activeView'
import { NoteRowContextMenu } from './NoteRowContextMenu'
import { NoteRowMenu } from './NoteRowMenu'
import { SortMenu } from './SortMenu'
import { trashWithUndo } from './trashWithUndo'

/** Each note's preview line, once per version of it (notes are replaced, not edited). */
const previews = new WeakMap<Note, string>()

/**
 * The line under a note's title: its first line with words, as the preview shows it, that isn't
 * what the title already shows.
 */
function preview(note: Note): string {
  let sub = previews.get(note)
  if (sub !== undefined) return sub
  sub = ''
  const title = displayTitle(note).toLowerCase()
  // An untitled note is named after its first line with words.
  let isTitle = !note.title?.trim()
  let read = 0
  for (const line of shownLines(note)) {
    if (++read > 50) break
    if (!hasWords(line.text)) continue
    const same = isTitle || titleText(line).toLowerCase() === title
    isTitle = false
    if (!same) {
      sub = clip(line.text, 80)
      break
    }
  }
  previews.set(note, sub)
  return sub
}

/**
 * Drops the tag filter once no note has its tag, so it can't turn itself back on when the tag is
 * used again. Mounted once with the app (App.tsx): tags change while no notes list is showing
 * too, on a phone with the Library closed and in zen mode.
 */
export function DropStaleTagFilter() {
  const stale = useAppStore((s) => {
    const tag = s.ui.tagFilter
    if (tag === null) return false
    for (const id in s.notes) {
      const n = s.notes[id]
      if (n.deletedAt === null && noteHasTag(n, tag)) return false
    }
    return true
  })
  useEffect(() => {
    const s = getStore().getState()
    if (stale && s.ui.tagFilter !== null) s.setUi({ tagFilter: null })
  }, [stale])
  return null
}

/** Pixels a wheel "line" scrolls, for wheels that count in lines rather than pixels. */
const LINE_PX = 40

/**
 * The row of tags to filter the list by. It scrolls sideways when they don't fit, fading at an
 * edge with more past it, and a plain mouse wheel scrolls it too, as on the tab strip.
 */
function TagFilter({
  tags,
  filter,
}: {
  tags: ReturnType<typeof tagCounts>
  filter: string | null
}) {
  const touch = useIsTouch()
  const row = useRef<HTMLDivElement>(null)
  const edges = useScrollEdges(row)
  // A mouse wheel only goes up and down: over a row that overflows, it moves it sideways.
  // Trackpads, tilting wheels and Shift+wheel scroll sideways already; Ctrl+wheel zooms. A
  // listener of its own: React's onWheel can't keep the page from scrolling as well.
  useEffect(() => {
    const el = row.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
      if (el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      const unit =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_PX
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? el.clientWidth
            : 1
      el.scrollLeft += e.deltaY * unit
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  return (
    <div
      ref={row}
      role="group"
      aria-label="Filter by tag"
      data-fade={edges}
      // Scrolled to by the keyboard, a chip stops clear of the fade.
      className="np-fade-x flex shrink-0 scroll-px-7 gap-1 overflow-x-auto px-2 pb-1.5 [scrollbar-width:none]"
    >
      {tags.map(({ tag, count }) => (
        <button
          key={tag}
          type="button"
          aria-pressed={tag === filter}
          aria-label={`${tag}, ${count} ${count === 1 ? 'note' : 'notes'}`}
          onClick={() =>
            getStore()
              .getState()
              .setUi({ tagFilter: tag === filter ? null : tag })
          }
          // A finger needs 44px; a mouse pointer, much less.
          className={`max-w-40 shrink-0 truncate rounded-full border border-border text-fg-muted hover:bg-bg-hover hover:text-fg aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-fg ${touch ? 'min-h-11 min-w-11 px-3 text-ui-13' : 'px-2 py-0.5 text-ui-11.5'}`}
        >
          {tag}
        </button>
      ))}
    </div>
  )
}

/** Rows drawn as the list opens, and at least as many more each time it nears their end. */
const PAGE = 60
/** How far past the bottom of the list's view rows are drawn ahead, in pixels. */
const AHEAD_PX = 800
/** About how tall a row is: the room kept below for the rows not drawn yet. */
const ROW_PX = 44

/** The list, sorted again only when the notes or their order change: not as the cursor moves. */
let sorted: { notes: AppState['notes']; by: NotesSort; list: Note[] } | undefined
function liveNotes(s: AppState): Note[] {
  if (sorted?.notes !== s.notes || sorted.by !== s.settings.notesSort)
    sorted = { notes: s.notes, by: s.settings.notesSort, list: liveNotesSorted(s) }
  return sorted.list
}

/** What a row does: one object for every row, kept from one redraw to the next (see NoteRow). */
interface RowActions {
  open(id: string): void
  trash(id: string, row: Element | null): void
  nextFocus(id: string): HTMLElement | null
  menu(id: string | null): void
  /** Touch: a finger down on a row, and up or away. */
  pressStart(id: string, pointerType: string): void
  pressEnd(): void
  /** Whether this click ends a long-press (which opened the menu, not the note). */
  wasLongPress(): boolean
}

/**
 * One note in the list. Drawn again only when something it shows changes: typing in a note
 * redraws its row, not every row.
 */
const NoteRow = memo(function NoteRow({
  note: n,
  active,
  inTab,
  touch,
  now,
  menuOpen,
  setSize,
  position,
  act,
}: {
  note: Note
  active: boolean
  inTab: boolean
  touch: boolean
  now: number
  menuOpen: boolean
  /** Given while the list is drawn only in part: how many rows there are, and where this is. */
  setSize?: number
  position?: number
  act: RowActions
}) {
  const title = displayTitle(n)
  const sub = preview(n)
  const row = (
    <li data-note={n.id} aria-setsize={setSize} aria-posinset={position} className="group relative">
      <button
        type="button"
        onClick={() => {
          if (!act.wasLongPress()) act.open(n.id)
        }}
        onContextMenu={
          touch
            ? (e) => {
                e.preventDefault()
                act.menu(n.id)
              }
            : undefined
        }
        onPointerDown={touch ? (e) => act.pressStart(n.id, e.pointerType) : undefined}
        onPointerUp={touch ? act.pressEnd : undefined}
        onPointerLeave={touch ? act.pressEnd : undefined}
        onPointerCancel={touch ? act.pressEnd : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) {
            e.preventDefault()
            // Held down, the key repeats: one press moves one note, not a note per repeat.
            if (!e.repeat) act.trash(n.id, e.currentTarget.closest('li'))
          }
        }}
        aria-current={active ? 'true' : undefined}
        className={
          rowClass(active) +
          // Its menu is open: which note the menu is about shows.
          (active ? '' : ' group-data-[state=open]:bg-bg-hover') +
          (touch ? ' min-h-12 pr-12' : '')
        }
      >
        <span className="flex items-center gap-1.5">
          {n.pinned && <Pin size={10} className="shrink-0 text-warn" aria-label="Pinned" />}
          {n.locked && (
            <LockKeyhole size={10} className="shrink-0 text-fg-muted" aria-label="Locked" />
          )}
          {/* Cut short to fit, it's there in full on hover. */}
          <span dir="auto" title={title} className="min-w-0 flex-1 truncate text-fg">
            {title}
          </span>
          {n.pad?.state === 'live' && (
            <>
              <span className="sr-only">, live pad</span>
              <span
                aria-hidden
                className="shrink-0 rounded border border-accent px-1 text-ui-10.5 font-medium leading-[14px] text-accent forced-colors:border-current"
              >
                Live
              </span>
            </>
          )}
          {inTab && (
            <span
              className="size-1.5 shrink-0 rounded-full bg-accent forced-color-adjust-none forced-colors:bg-current group-focus-within:invisible group-hover:invisible"
              title="Open in a tab"
            />
          )}
          <span className="shrink-0 text-ui-10.5 tabular-nums text-fg-faint group-focus-within:invisible group-hover:invisible">
            {relativeTime(lastEdited(n), now)}
          </span>
        </span>
        {sub && (
          <span dir="auto" className="block truncate text-ui-11.5 text-fg-faint">
            {sub}
          </span>
        )}
        {!!n.tags?.length && (
          <span dir="auto" className="block truncate text-ui-11 text-fg-muted">
            {n.tags.map((t) => `#${t}`).join(' ')}
          </span>
        )}
      </button>
      {touch ? (
        <NoteRowMenu
          note={n}
          title={title}
          onOpen={() => act.open(n.id)}
          onTrash={() => trashWithUndo(n.id)}
          focusAfterTrash={() => act.nextFocus(n.id)}
          open={menuOpen}
          onOpenChange={(o) => act.menu(o ? n.id : null)}
        />
      ) : (
        // Shown on hover or focus in the row, and only then clickable: hidden, it can't
        // take a click meant for the row under it.
        <button
          type="button"
          aria-label={`Move “${title}” to Trash`}
          title="Move to Trash (Delete)"
          onClick={(e) => act.trash(n.id, e.currentTarget.closest('li'))}
          className="pointer-events-none absolute right-1 top-1 grid size-6 place-items-center rounded text-fg-muted opacity-0 hover:bg-bg-elev outline-none hover:text-danger focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
        >
          <Trash2 size={13} />
        </button>
      )}
    </li>
  )
  if (touch) return row
  return (
    <NoteRowContextMenu note={n} focusAfterTrash={() => act.nextFocus(n.id)}>
      {row}
    </NoteRowContextMenu>
  )
})

/**
 * All notes, newest first. `onOpened` runs after a note is opened (the phone Library closes);
 * on touch screens each row has a ⋯ menu instead of the hover-only trash button.
 */
export function NotesList({ onOpened }: { onOpened?: () => void } = {}) {
  const touch = useIsTouch()
  // Touch: ⋯ or a long-press (500ms) on a row opens its menu.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const allNotes = useAppStore(useShallow(liveNotes))
  const tags = useMemo(() => tagCounts(allNotes), [allNotes])
  const wanted = useAppStore((s) => s.ui.tagFilter)
  // A filter on a tag that no longer exists shows everything (until it's dropped, just after).
  const filter = tags.find((t) => wanted !== null && sameTag(t.tag, wanted))?.tag ?? null
  const notes = filter ? allNotes.filter((n) => noteHasTag(n, filter)) : allNotes
  const activeId = useAppStore((s) => s.session.activeTabId)
  const openIds = useAppStore((s) => s.session.openTabIds)
  // There are notes, and every one of them is in Trash: the list says so, with a way there.
  const allInTrash = useAppStore((s) => notes.length === 0 && Object.keys(s.notes).length > 0)
  const now = useNow()
  const list = useRef<HTMLUListElement>(null)
  // A long list is drawn as far as it's scrolled, and a little further: rows past that are
  // room kept for them, drawn as they come near.
  const [drawn, setDrawn] = useState(PAGE)
  const cut = notes.length > drawn
  const end = useRef<HTMLLIElement>(null)
  const drawAhead = () => {
    const el = list.current
    if (!el || !end.current) return
    const below = end.current.getBoundingClientRect().top - el.getBoundingClientRect().top
    const short = el.clientHeight + AHEAD_PX - below
    if (short <= 0) return
    const rowPx = (below + el.scrollTop) / drawn || ROW_PX
    setDrawn(drawn + PAGE + Math.ceil(short / rowPx))
  }
  const opened = useRef(onOpened)
  useLayoutEffect(() => {
    opened.current = onOpened
  })
  const [act] = useState<RowActions>(() => {
    const s = () => getStore().getState()
    let press: ReturnType<typeof setTimeout> | undefined
    let longPress = false
    // Where focus goes when a row leaves: the next row (or the one before), else the list
    // itself, never lost to the page.
    const nextFocus = (id: string): HTMLElement | null => {
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('li[data-note]') ?? [])]
      const at = rows.findIndex((r) => r.dataset.note === id)
      const row = at < 0 ? undefined : (rows[at + 1] ?? rows[at - 1])
      return row?.querySelector<HTMLElement>('button') ?? list.current
    }
    const pressEnd = () => {
      clearTimeout(press)
      press = undefined
    }
    return {
      open(id) {
        s().openNote(id)
        opened.current?.()
      },
      /** Move a note to Trash from its row (Delete, or its trash button). */
      trash(id, row) {
        const target = row?.contains(document.activeElement) ? nextFocus(id) : null
        // The note that opens in its place leaves the focus on the list, as a tab the arrow
        // keys moved to keeps it: the next Delete moves the next note, not a letter of it.
        keepFocusOnTab(target)
        trashWithUndo(id)
        target?.focus()
      },
      nextFocus,
      menu: setMenuFor,
      pressStart(id, pointerType) {
        longPress = false
        // A second finger (a pinch, a two-finger tap) is no long-press: it cancels the first
        // one's.
        if (press !== undefined) return pressEnd()
        // A mouse beside the touch screen right-clicks for the menu instead.
        if (pointerType === 'mouse') return
        press = setTimeout(() => {
          press = undefined
          longPress = true
          setMenuFor(id)
        }, 500)
      },
      pressEnd,
      wasLongPress() {
        const was = longPress
        longPress = false
        return was
      },
    }
  })

  return (
    <>
      <PanelHeader
        title="Notes"
        count={notes.length}
        action={
          <>
            <SortMenu />
            <button
              type="button"
              aria-label="New note"
              title="New note"
              onClick={() => {
                getStore().getState().newNote()
                onOpened?.()
              }}
              className="grid size-6 place-items-center rounded text-fg-muted hover:bg-bg-hover hover:text-fg max-sm:size-11"
            >
              <Plus size={14} />
            </button>
          </>
        }
      />
      {tags.length > 0 && <TagFilter tags={tags} filter={filter} />}
      <ul
        ref={list}
        aria-label="Notes"
        // Focus lands here when the last note leaves the list.
        tabIndex={-1}
        onScroll={cut ? drawAhead : undefined}
        onFocus={
          cut
            ? (e) => {
                // Tabbing down the list: rows come before the keyboard reaches the last one.
                const at = Number(e.target.closest('li')?.getAttribute('aria-posinset'))
                if (at > drawn - 10) setDrawn(drawn + PAGE)
              }
            : undefined
        }
        className="flex-1 overflow-y-auto px-1.5 pb-2"
      >
        {(cut ? notes.slice(0, drawn) : notes).map((n, i) => (
          <NoteRow
            key={n.id}
            note={n}
            active={n.id === activeId}
            inTab={openIds.includes(n.id)}
            touch={touch}
            now={now}
            menuOpen={menuFor === n.id}
            setSize={cut ? notes.length : undefined}
            position={cut ? i + 1 : undefined}
            act={act}
          />
        ))}
        {cut && (
          <li ref={end} aria-hidden="true" style={{ height: (notes.length - drawn) * ROW_PX }} />
        )}
        {notes.length === 0 && (
          <li className="px-2 py-6 text-center text-ui-12 text-fg-faint">
            {allInTrash ? (
              <>
                <span className="block">All your notes are in Trash.</span>
                <button
                  type="button"
                  onClick={() => {
                    // This button goes as the Trash shows: the list there takes the focus.
                    getStore().getState().setUi({ focusTrash: true })
                    COMMANDS.find((c) => c.id === 'view.trash')?.run({ store: getStore() })
                  }}
                  className={`mt-1 rounded text-accent hover:bg-bg-hover ${touch ? 'min-h-11 px-3' : 'px-2 py-0.5'}`}
                >
                  Show Trash
                </button>
              </>
            ) : (
              'No notes yet.'
            )}
          </li>
        )}
      </ul>
    </>
  )
}

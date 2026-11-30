import { LockKeyhole, Pin, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { noteHasTag, sameTag, tagCounts } from '../../domain/tags'
import { useShallow } from 'zustand/react/shallow'
import { lastEdited } from '../../domain/edited'
import { clip, hasWords, shownLines } from '../../domain/plainText'
import { displayTitle, titleText } from '../../domain/title'
import type { Note } from '../../domain/types'
import { relativeTime } from '../../lib/relativeTime'
import { useNow } from '../../lib/useNow'
import { useScrollEdges } from '../../lib/useScrollEdges'
import { liveNotesSorted } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { PanelHeader } from './panelParts'
import { rowClass } from './rowClass'
import { useIsTouch } from '../../lib/media'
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
    return (
      tag !== null &&
      !Object.values(s.notes).some((n) => n.deletedAt === null && noteHasTag(n, tag))
    )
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

/**
 * All notes, newest first. `onOpened` runs after a note is opened (the phone Library closes);
 * on touch screens each row has a ⋯ menu instead of the hover-only trash button.
 */
export function NotesList({ onOpened }: { onOpened?: () => void } = {}) {
  const touch = useIsTouch()
  // Touch: ⋯ or a long-press (500ms) on a row opens its menu.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const press = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const endPress = () => {
    clearTimeout(press.current)
    press.current = undefined
  }
  const longPress = useRef(false)
  const allNotes = useAppStore(useShallow(liveNotesSorted))
  const tags = useMemo(() => tagCounts(allNotes), [allNotes])
  const wanted = useAppStore((s) => s.ui.tagFilter)
  // A filter on a tag that no longer exists shows everything (until it's dropped, just after).
  const filter = tags.find((t) => wanted !== null && sameTag(t.tag, wanted))?.tag ?? null
  const notes = filter ? allNotes.filter((n) => noteHasTag(n, filter)) : allNotes
  const activeId = useAppStore((s) => s.session.activeTabId)
  const openIds = useAppStore((s) => s.session.openTabIds)
  const s = () => getStore().getState()
  const now = useNow()
  const list = useRef<HTMLUListElement>(null)
  // Where focus goes when a row leaves: the next row (or the one before), else the list itself,
  // never lost to the page.
  const nextFocus = (id: string): HTMLElement | null => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('li[data-note]') ?? [])]
    const at = rows.findIndex((r) => r.dataset.note === id)
    const row = at < 0 ? undefined : (rows[at + 1] ?? rows[at - 1])
    return row?.querySelector<HTMLElement>('button') ?? list.current
  }
  /** Move a note to Trash from its row (Delete, or its trash button). */
  const trashRow = (id: string, row: Element | null) => {
    const target = row?.contains(document.activeElement) ? nextFocus(id) : null
    trashWithUndo(id)
    target?.focus()
  }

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
                s().newNote()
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
        className="flex-1 overflow-y-auto px-1.5 pb-2"
      >
        {notes.map((n) => {
          const title = displayTitle(n)
          const sub = preview(n)
          return (
            <li key={n.id} data-note={n.id} className="group relative">
              <button
                type="button"
                onClick={() => {
                  if (longPress.current) return void (longPress.current = false)
                  s().openNote(n.id)
                  onOpened?.()
                }}
                onContextMenu={
                  touch
                    ? (e) => {
                        e.preventDefault()
                        setMenuFor(n.id)
                      }
                    : undefined
                }
                onPointerDown={
                  touch
                    ? (e) => {
                        longPress.current = false
                        // A second finger (a pinch, a two-finger tap) is no long-press: it
                        // cancels the first one's.
                        if (press.current !== undefined) return endPress()
                        // A mouse beside the touch screen right-clicks for the menu instead.
                        if (e.pointerType === 'mouse') return
                        press.current = setTimeout(() => {
                          press.current = undefined
                          longPress.current = true
                          setMenuFor(n.id)
                        }, 500)
                      }
                    : undefined
                }
                onPointerUp={touch ? endPress : undefined}
                onPointerLeave={touch ? endPress : undefined}
                onPointerCancel={touch ? endPress : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) {
                    e.preventDefault()
                    // Held down, the key repeats: one press moves one note, not a note per repeat.
                    if (!e.repeat) trashRow(n.id, e.currentTarget.closest('li'))
                  }
                }}
                aria-current={n.id === activeId ? 'true' : undefined}
                className={rowClass(n.id === activeId) + (touch ? ' min-h-12 pr-12' : '')}
              >
                <span className="flex items-center gap-1.5">
                  {n.pinned && <Pin size={10} className="shrink-0 text-warn" aria-label="Pinned" />}
                  {n.locked && (
                    <LockKeyhole size={10} className="shrink-0 text-fg-muted" aria-label="Locked" />
                  )}
                  {/* Cut short to fit, it's there in full on hover. */}
                  <span title={title} className="min-w-0 flex-1 truncate text-fg">
                    {title}
                  </span>
                  {openIds.includes(n.id) && (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-accent group-focus-within:invisible group-hover:invisible"
                      title="Open in a tab"
                    />
                  )}
                  <span className="shrink-0 text-ui-10.5 tabular-nums text-fg-faint group-focus-within:invisible group-hover:invisible">
                    {relativeTime(lastEdited(n), now)}
                  </span>
                </span>
                {sub && <span className="block truncate text-ui-11.5 text-fg-faint">{sub}</span>}
                {!!n.tags?.length && (
                  <span className="block truncate text-ui-11 text-fg-muted">
                    {n.tags.map((t) => `#${t}`).join(' ')}
                  </span>
                )}
              </button>
              {touch ? (
                <NoteRowMenu
                  note={n}
                  title={title}
                  onOpen={() => {
                    s().openNote(n.id)
                    onOpened?.()
                  }}
                  onTrash={() => trashWithUndo(n.id)}
                  focusAfterTrash={() => nextFocus(n.id)}
                  open={menuFor === n.id}
                  onOpenChange={(o) => setMenuFor(o ? n.id : null)}
                />
              ) : (
                // Shown on hover or focus in the row, and only then clickable: hidden, it can't
                // take a click meant for the row under it.
                <button
                  type="button"
                  aria-label={`Move “${title}” to Trash`}
                  title="Move to Trash (Delete)"
                  onClick={(e) => trashRow(n.id, e.currentTarget.closest('li'))}
                  className="pointer-events-none absolute right-1 top-1 grid size-6 place-items-center rounded text-fg-muted opacity-0 hover:bg-bg-hover outline-none hover:text-danger focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          )
        })}
        {notes.length === 0 && (
          <li className="px-2 py-6 text-center text-ui-12 text-fg-faint">No notes yet.</li>
        )}
      </ul>
    </>
  )
}

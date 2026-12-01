import { useIsTouch } from '../../lib/media'
import { RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { TRASH_RETENTION_DAYS } from '../../domain/defaults'
import { displayTitle } from '../../domain/title'
import { relativeTime } from '../../lib/relativeTime'
import { useNow } from '../../lib/useNow'
import { trashedNotes } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { toast } from '../../ui/toast'
import { PanelHeader } from './panelParts'

type Pending = { kind: 'one'; id: string; title: string } | { kind: 'all' } | null

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ago = new Intl.RelativeTimeFormat('en-US')

/** "Deleted just now", "Deleted 3 days ago", or the date once it's a week old: "Deleted Nov 20". */
function deletedWhen(at: number, now: number): string {
  const diff = Math.max(0, now - at)
  if (diff < MIN) return 'Deleted just now'
  if (diff < HOUR) return `Deleted ${ago.format(-Math.floor(diff / MIN), 'minute')}`
  if (diff < DAY) return `Deleted ${ago.format(-Math.floor(diff / HOUR), 'hour')}`
  if (diff < 7 * DAY) return `Deleted ${ago.format(-Math.floor(diff / DAY), 'day')}`
  return `Deleted ${relativeTime(at, now)}`
}

/** `onOpened` runs after Open on a restored note's toast opens it (the phone Library closes). */
export function TrashPanel({ onOpened }: { onOpened?: () => void } = {}) {
  const notes = useAppStore(useShallow(trashedNotes))
  const [pending, setPending] = useState<Pending>(null)
  const s = () => getStore().getState()
  const now = useNow()
  const touch = useIsTouch()
  const btnSize = touch ? 'size-11' : 'size-6'
  const list = useRef<HTMLUListElement>(null)
  // Where focus goes after a row leaves: the same button on the next row (or the one before),
  // else the list itself, never lost to the page.
  const nextFocus = (id: string, button: 'restore' | 'delete'): HTMLElement | null => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('li[data-note]') ?? [])]
    const at = rows.findIndex((r) => r.dataset.note === id)
    const row = rows[at + 1] ?? rows[at - 1]
    return row?.querySelector<HTMLElement>(`[data-action="${button}"]`) ?? list.current
  }
  const afterConfirm = useRef<HTMLElement | null>(null)

  // Show Trash brings focus to the list; opened from the rail or the phone's Library, the
  // panel leaves focus where it was.
  const focusTrash = useAppStore((s) => s.ui.focusTrash)
  useEffect(() => {
    if (!focusTrash) return
    list.current?.focus()
    getStore().getState().setUi({ focusTrash: false })
  }, [focusTrash])

  const restore = (id: string, title: string) => {
    const target = nextFocus(id, 'restore')
    s().restoreNote(id)
    target?.focus()
    toast(`Restored “${title}”`, {
      action: {
        label: 'Open',
        run: () => {
          getStore().getState().openNote(id)
          onOpened?.()
        },
      },
    })
  }

  return (
    <>
      <PanelHeader
        title="Trash"
        count={notes.length}
        action={
          notes.length > 0 && (
            <button
              type="button"
              onClick={() => setPending({ kind: 'all' })}
              // A finger needs 44px, on a tablet as on a phone; a mouse pointer, much less.
              className={`rounded text-ui-11.5 text-fg-muted hover:bg-bg-hover hover:text-danger max-sm:min-h-11 max-sm:px-3 ${touch ? 'min-h-11 px-3' : 'px-1.5 py-0.5'}`}
            >
              Empty Trash
            </button>
          )
        }
      />
      <p className="px-3 pb-2 text-ui-11 leading-snug text-fg-faint">
        Notes here are deleted for good after {TRASH_RETENTION_DAYS} days.
      </p>
      <ul
        ref={list}
        aria-label="Trashed notes"
        // Focus lands here when the last note leaves the list.
        tabIndex={-1}
        className="flex-1 overflow-y-auto px-1.5 pb-2"
      >
        {notes.map((n) => {
          const title = displayTitle(n)
          return (
            <li
              key={n.id}
              data-note={n.id}
              className="group flex items-center gap-1 rounded-md px-2 py-1.5 hover:bg-bg-hover"
            >
              <span className="min-w-0 flex-1">
                <span
                  dir="auto"
                  title={title}
                  className="block truncate text-ui-12.5 text-fg-muted"
                >
                  {title}
                </span>
                <span className="text-ui-10.5 text-fg-faint">
                  {deletedWhen(n.deletedAt ?? now, now)}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Restore ${title}`}
                title="Restore"
                data-action="restore"
                onClick={() => restore(n.id, title)}
                className={`grid ${btnSize} place-items-center rounded text-fg-muted hover:bg-bg-elev hover:text-fg`}
              >
                <RotateCcw size={13} />
              </button>
              <button
                type="button"
                aria-label={`Delete ${title} permanently`}
                title="Delete permanently"
                data-action="delete"
                onClick={() => setPending({ kind: 'one', id: n.id, title })}
                className={`grid ${btnSize} place-items-center rounded text-fg-muted hover:bg-bg-elev hover:text-danger`}
              >
                <Trash2 size={13} />
              </button>
            </li>
          )
        })}
        {notes.length === 0 && (
          <li className="px-2 py-6 text-center text-ui-12 text-fg-faint">Trash is empty.</li>
        )}
      </ul>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        danger
        title={
          pending?.kind === 'one'
            ? `Delete “${pending.title}” permanently?`
            : `Empty Trash (${notes.length} ${notes.length === 1 ? 'note' : 'notes'})?`
        }
        description="This can’t be undone."
        confirmLabel={pending?.kind === 'one' ? 'Delete permanently' : 'Empty Trash'}
        onConfirm={() => {
          if (pending?.kind === 'one') {
            afterConfirm.current = nextFocus(pending.id, 'delete')
            s().purgeNote(pending.id)
          } else {
            afterConfirm.current = list.current
            s().emptyTrash()
          }
          setPending(null)
        }}
        onCloseAutoFocus={(e) => {
          // The button that opened it may be gone with its note.
          const target = afterConfirm.current
          afterConfirm.current = null
          if (!target) return
          e.preventDefault()
          target.focus()
        }}
      />
    </>
  )
}

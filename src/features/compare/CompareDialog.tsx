/**
 * Compare a note's current text with an earlier version or another note: side by side with the
 * changes marked on laptops, one combined view (removed lines shown in place) on phones.
 */
import { getChunks, MergeView, unifiedMergeView, type Chunk } from '@codemirror/merge'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import * as Dialog from '@radix-ui/react-dialog'
import { ChevronDown, ChevronUp, GitCompare, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { useStore } from 'zustand'
import { editorFontStack } from '../../domain/defaults'
import { lastEdited } from '../../domain/edited'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { useIsPhone } from '../../lib/media'
import { platform } from '../../lib/platform'
import { useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { calmEditorTheme } from '../editor/theme'
import { useNoteFont } from '../editor/useNoteFont'
import { compareStore, type CompareSide } from './compareStore'
import { compareSide, diffConfig } from './compareView'

const readOnly: Extension = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  EditorView.lineWrapping,
  calmEditorTheme,
]

const changes = (n: number) =>
  n === 0 ? 'No differences' : `${n} ${n === 1 ? 'change' : 'changes'}`

/** Goes to the next change (1) or the previous one (-1). */
type Step = (dir: 1 | -1) => void

/** Scrolls a place in the text to the middle of the view. */
const toMiddle = (view: EditorView, pos: number) =>
  view.dispatch({
    effects: EditorView.scrollIntoView(Math.min(pos, view.state.doc.length), { y: 'center' }),
  })

/**
 * Mounts the comparison into a div; reports how many changed blocks there are, and steps from
 * one to the next (reporting which) while it's there.
 */
function Differences({
  before,
  after,
  beforeName,
  afterName,
  combined,
  font,
  onCount,
  onAt,
  stepRef,
}: {
  before: string
  after: string
  /** What each text is called (the labels above them), for screen readers. */
  beforeName: string
  afterName: string
  combined: boolean
  /** The note's editor font, for both texts. */
  font: string
  onCount(n: number): void
  /** The change gone to, counting from 1. */
  onAt(n: number): void
  stepRef: RefObject<Step | null>
}) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const parent = host.current
    if (!parent) return
    let chunks: readonly Chunk[]
    let show: (chunk: Chunk) => void
    let destroy: () => void
    if (combined) {
      const view = new EditorView({
        parent,
        state: EditorState.create({
          doc: after,
          extensions: [
            readOnly,
            compareSide(`${afterName}, compared with ${beforeName}`, true),
            unifiedMergeView({ original: before, mergeControls: false, gutter: false, diffConfig }),
          ],
        }),
      })
      chunks = getChunks(view.state)?.chunks ?? []
      show = (chunk) => toMiddle(view, chunk.fromB)
      destroy = () => view.destroy()
    } else {
      const view = new MergeView({
        parent,
        a: { doc: before, extensions: [readOnly, compareSide(beforeName)] },
        b: { doc: after, extensions: [readOnly, compareSide(afterName)] },
        collapseUnchanged: { margin: 3, minSize: 6 },
        gutter: false,
        diffConfig,
      })
      chunks = view.chunks
      // A change that only took lines out has them on the earlier side alone.
      show = (chunk) =>
        chunk.fromB === chunk.toB ? toMiddle(view.a, chunk.fromA) : toMiddle(view.b, chunk.fromB)
      destroy = () => view.destroy()
    }
    onCount(chunks.length)
    let at = -1
    stepRef.current = (dir) => {
      if (!chunks.length) return
      at = at < 0 ? (dir > 0 ? 0 : chunks.length - 1) : (at + dir + chunks.length) % chunks.length
      show(chunks[at])
      onAt(at + 1)
    }
    return () => {
      stepRef.current = null
      destroy()
    }
  }, [before, after, beforeName, afterName, combined, onCount, onAt, stepRef])
  return (
    <div
      ref={host}
      role="region"
      aria-label="Differences"
      className="np-compare min-h-0 flex-1 overflow-auto rounded-md border border-border bg-bg"
      style={{ '--editor-font': font } as CSSProperties}
    />
  )
}

/** The other notes, to compare the current one with. */
function NotePicker({ noteId }: { noteId: string }) {
  const notes = useAppStore((s) => s.notes)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const others = Object.values(notes).filter(
    (n) => n.id !== noteId && n.deletedAt === null && !n.locked,
  )
  const options = others
    .filter((n) => !q || displayTitle(n).toLowerCase().includes(q))
    .sort((a, b) => lastEdited(b) - lastEdited(a))
    .slice(0, 100)
  const none = options.length === 0
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Find a note to compare with…"
        aria-label="Find a note"
        dir="auto"
        className="h-9 rounded-md border border-border-field bg-bg px-2.5 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11"
      />
      <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border p-1">
        {/* Always there, so screen readers hear when nothing matches. */}
        <p role="status" className={none ? 'px-2 py-1.5 text-ui-12.5 text-fg-muted' : undefined}>
          {none &&
            (others.length
              ? `No notes match “${query.trim()}”.`
              : 'No other notes to compare with.')}
        </p>
        {options.map((n) => (
          <button
            key={n.id}
            type="button"
            onClick={() =>
              compareStore
                .getState()
                .pick({ label: displayTitle(n), text: n.content, noteId: n.id })
            }
            dir="auto"
            className="block min-h-9 w-full truncate rounded px-2 py-1.5 text-left text-ui-13 text-fg hover:bg-bg-hover max-sm:min-h-11"
          >
            {displayTitle(n)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** A note whose text can't be shown here any more: locked, in Trash, or deleted for good. */
const unreadable = (n: Note | undefined) => !n || !!n.locked || n.deletedAt !== null

const stepButton =
  'grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg max-sm:size-11'

export function CompareDialog() {
  const noteId = useStore(compareStore, (s) => s.noteId)
  const other = useStore(compareStore, (s) => s.other)
  // Another window can lock the note (or the one it's compared with), put it in Trash or delete
  // it for good: its text mustn't stay on screen, so Compare closes.
  const gone = useAppStore(
    (s) =>
      noteId !== null &&
      (unreadable(s.notes[noteId]) || (!!other?.noteId && unreadable(s.notes[other.noteId]))),
  )
  const note = useAppStore((s) => (noteId && !gone ? s.notes[noteId] : undefined))
  useEffect(() => {
    if (gone) compareStore.getState().close()
  }, [gone])
  const font = useNoteFont(noteId)
  const phone = useIsPhone()
  // The count, and the change gone to, belong to one comparison, so a new one never shows the
  // last one's.
  const [counted, setCounted] = useState<{ of: unknown; n: number; at: number | null } | null>(null)
  const count = counted && counted.of === other ? counted.n : null
  const at = counted && counted.of === other ? counted.at : null
  const onCount = useCallback((n: number) => setCounted({ of: other, n, at: null }), [other])
  const onAt = useCallback((n: number) => setCounted((c) => c && { ...c, at: n }), [])
  const stepRef = useRef<Step | null>(null)
  const close = () => compareStore.getState().close()
  const alt = platform() === 'mac' ? '⌥' : 'Alt+'
  const current = note ? `${displayTitle(note)} (now)` : ''

  return (
    <Dialog.Root open={!!note} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby={undefined}
          // Alt+↓ and Alt+↑ go from change to change, wherever focus is in the dialog.
          onKeyDown={(e) => {
            const dir = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
            if (!dir || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !stepRef.current)
              return
            e.preventDefault()
            stepRef.current(dir)
          }}
          className="fixed left-1/2 top-[6vh] z-50 flex h-[84vh] w-[min(1100px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-border bg-bg-elev p-4 shadow-xl"
        >
          <div className="flex items-center gap-2">
            <GitCompare size={16} className="shrink-0 text-fg-muted" />
            <Dialog.Title className="text-sm font-medium text-fg">Compare</Dialog.Title>
            {/* There all through a comparison, so screen readers hear the count and each step. */}
            {other && (
              <span role="status" className="text-ui-12 text-fg-muted">
                {count === null ? '' : at === null ? changes(count) : `Change ${at} of ${count}`}
              </span>
            )}
            {other && !!count && (
              <>
                <button
                  type="button"
                  aria-label="Previous change"
                  aria-keyshortcuts="Alt+ArrowUp"
                  title={`Previous change (${alt}↑)`}
                  onClick={() => stepRef.current?.(-1)}
                  className={stepButton}
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  type="button"
                  aria-label="Next change"
                  aria-keyshortcuts="Alt+ArrowDown"
                  title={`Next change (${alt}↓)`}
                  onClick={() => stepRef.current?.(1)}
                  className={stepButton}
                >
                  <ChevronDown size={15} />
                </button>
              </>
            )}
            <Dialog.Close
              aria-label="Close"
              className="ml-auto grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
            >
              <X size={15} />
            </Dialog.Close>
          </div>
          {note && !other && <NotePicker noteId={note.id} />}
          {note && other && (
            <>
              <Labels other={other} current={current} combined={phone} />
              <Differences
                before={other.text}
                after={note.content}
                beforeName={other.label}
                afterName={current}
                combined={phone}
                font={editorFontStack(font)}
                onCount={onCount}
                onAt={onAt}
                stepRef={stepRef}
              />
            </>
          )}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Labels({
  other,
  current,
  combined,
}: {
  other: CompareSide
  current: string
  combined: boolean
}) {
  const label = 'min-w-0 truncate text-ui-12 text-fg-muted'
  if (combined)
    return (
      <p className="text-ui-12 text-fg-muted">
        <span className="text-danger">− {other.label}</span> ·{' '}
        <span className="text-ok">+ {current}</span>
      </p>
    )
  return (
    <div className="grid grid-cols-2 gap-3">
      <span dir="auto" className={label}>
        {other.label}
      </span>
      <span dir="auto" className={label}>
        {current}
      </span>
    </div>
  )
}

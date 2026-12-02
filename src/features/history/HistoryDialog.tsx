/**
 * Version history for one note: earlier states saved as you type (see db/versionsRepo).
 * Pick one to read it, then restore it; the text it replaces is kept as a version too, and the
 * toast's Undo puts it straight back. A centred dialog on laptops, a bottom sheet on phones.
 */
import * as Dialog from '@radix-ui/react-dialog'
import { History, X } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'
import { useStore } from 'zustand'
import type { BlankleafDB, VersionRow } from '../../db/db'
import { listVersions, saveVersion } from '../../db/versionsRepo'
import { displayTitle } from '../../domain/title'
import { getActiveDb } from '../../store/dataReset'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { toast } from '../../ui/toast'
import { compareStore } from '../compare/compareStore'
import { PAD_COPY_READ_ONLY, padAllowsEditsNow, usePadAllowsEdits } from '../pad/padCollab'
import { historyStore } from './historyStore'
import { whenLabel } from './whenLabel'

const firstLine = (text: string) => text.trim().split('\n')[0].slice(0, 80) || '(blank lines)'

/** A version's time mid-sentence: "today, 14:05", but a date keeps its capitals ("Nov 27"). */
const midSentence = (label: string) =>
  /^(Just now|Today|Yesterday)\b/.test(label) ? label[0].toLowerCase() + label.slice(1) : label

/**
 * Save the text a restore replaced, so it can always be found again. The version restored
 * stays too, even the oldest of a full history, so Undo loses nothing.
 */
const keepReplaced = (db: BlankleafDB, noteId: string, text: string, restored?: number) =>
  saveVersion(db, noteId, text, Date.now(), { force: true, keep: restored })

type Entry = { key: string; label: string; content: string; at: number | null; id?: number }

export function HistoryDialog() {
  const noteId = useStore(historyStore, (s) => s.noteId)
  const opened = useStore(historyStore, (s) => s.opened)
  const note = useAppStore((s) => (noteId ? s.notes[noteId] : undefined))
  // Loaded versions, tagged with the note they belong to (so a stale list never shows) and the
  // time they were read (relative times like "12 min ago" are measured from then).
  const [loaded, setLoaded] = useState<{ noteId: string; list: VersionRow[]; now: number } | null>(
    null,
  )
  // The version picked, tagged with the opening it was picked in: each opening starts on "Now".
  const [picked, setPicked] = useState({ opened: 0, index: 0 })
  const close = () => historyStore.getState().close()
  const db = getActiveDb()
  // A guest's copy of an ended pad is read-only; a live pad takes a restore once it runs here, so
  // the restored text reaches everyone in it rather than only this note.
  const editable = usePadAllowsEdits(noteId, note?.pad)

  useEffect(() => {
    if (!noteId || !db) return
    let alive = true
    void listVersions(db, noteId).then(
      (list) => alive && setLoaded({ noteId, list, now: Date.now() }),
      (e) => {
        // Storage closed or failing (cleared in another window, say): nothing earlier to show.
        console.error('Blankleaf: could not load versions', e)
        if (alive) setLoaded({ noteId, list: [], now: Date.now() })
      },
    )
    return () => {
      alive = false
    }
  }, [noteId, db])
  const versions = loaded && loaded.noteId === noteId ? loaded.list : null
  const pickedIndex = picked.opened === opened ? picked.index : 0
  const pick = (index: number) => setPicked({ opened, index })

  const entries: Entry[] = note
    ? [
        { key: 'now', label: 'Now', content: note.content, at: null },
        ...(versions ?? [])
          .filter((v, i) => i > 0 || v.content !== note.content)
          .map((v) => ({
            key: String(v.id),
            label: whenLabel(v.at),
            content: v.content,
            at: v.at,
            id: v.id,
          })),
      ]
    : []
  const current = entries[Math.min(pickedIndex, entries.length - 1)]

  const restore = () => {
    if (!noteId || !note || !current || current.at === null || !editable) return
    const before = note.content
    getStore().getState().updateContent(noteId, current.content)
    close()
    toast(`Restored the version from ${midSentence(current.label)}.`, {
      action: {
        label: 'Undo',
        run: () => {
          if (padAllowsEditsNow(noteId, getStore().getState().notes[noteId]?.pad))
            getStore().getState().updateContent(noteId, before)
          else
            toast(
              getStore().getState().notes[noteId]?.pad?.state === 'live'
                ? 'Undo waits until the live pad is connected in this tab.'
                : PAD_COPY_READ_ONLY,
            )
        },
      },
    })
    // The restore stands either way (and Undo still has the text); a full disk only means the
    // replaced text isn't kept in History.
    if (db)
      void keepReplaced(db, noteId, before, current.id).catch((e) =>
        console.error('Blankleaf: could not keep the replaced text as a version', e),
      )
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const index = Math.max(0, Math.min(entries.length - 1, pickedIndex + step))
    pick(index)
    // Focus stays on the list itself, so the chosen version is brought into view here.
    const next = entries[index]
    if (next) document.getElementById(`version-${next.key}`)?.scrollIntoView({ block: 'nearest' })
  }

  return (
    <Dialog.Root open={!!noteId && !!note} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="np-overlay fixed inset-0 z-40" />
        <DialogSurface
          aria-describedby="history-hint"
          className="fixed left-1/2 top-[8vh] z-50 flex max-h-[80vh] w-[min(760px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-border bg-bg-elev p-4 shadow-xl"
        >
          <div className="flex items-center gap-2">
            <History size={16} className="shrink-0 text-fg-muted" />
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-sm font-medium text-fg">Version history</Dialog.Title>
              {note && (
                <p dir="auto" className="truncate text-ui-12 text-fg-muted">
                  {displayTitle(note)}
                </p>
              )}
            </div>
            <Dialog.Close
              aria-label="Close"
              className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
            >
              <X size={15} />
            </Dialog.Close>
          </div>

          <div className="grid min-h-0 flex-1 gap-3 sm:grid-cols-[220px_1fr]">
            <div
              role="listbox"
              aria-label="Versions"
              tabIndex={0}
              onKeyDown={onKeyDown}
              aria-activedescendant={current ? `version-${current.key}` : undefined}
              className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-md border border-border p-1 outline-none focus-visible:ring-2 focus-visible:ring-accent sm:max-h-none"
            >
              {entries.map((e, i) => (
                <div
                  key={e.key}
                  id={`version-${e.key}`}
                  role="option"
                  aria-selected={i === pickedIndex}
                  onClick={() => pick(i)}
                  className="cursor-pointer rounded px-2 py-1.5 text-left aria-selected:bg-accent-soft aria-[selected=false]:hover:bg-bg-hover max-sm:py-2.5"
                >
                  <span className="block text-ui-12.5 text-fg">{e.label}</span>
                  <span dir="auto" className="block truncate text-ui-11.5 text-fg-muted">
                    {firstLine(e.content)}
                  </span>
                </div>
              ))}
              {/* Only "Now": the one version saved can be the text as it is now. */}
              {versions && entries.length === 1 && (
                <p className="px-2 py-1.5 text-ui-12 text-fg-muted">
                  No earlier versions yet. They’re saved every few minutes while you write.
                </p>
              )}
              {!db && (
                <p className="px-2 py-1.5 text-ui-12 text-fg-muted">
                  Version history needs browser storage, which isn’t available here.
                </p>
              )}
            </div>
            <pre
              role="region"
              aria-label="Version text"
              tabIndex={0}
              className="min-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-bg p-3 font-mono text-ui-12.5 leading-relaxed text-fg"
            >
              {current?.content}
            </pre>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <p id="history-hint" className="mr-auto text-ui-11.5 text-fg-faint">
              Saved every few minutes while you write · the latest 50 are kept, on this device only.
            </p>
            {note?.pad && !editable && (
              <p id="history-pad" className="w-full text-ui-12 text-fg-muted">
                {note.pad.state === 'live'
                  ? 'Restoring waits until the live pad is connected in this tab.'
                  : PAD_COPY_READ_ONLY}
              </p>
            )}
            <button
              type="button"
              disabled={!current || current.at === null || !note}
              onClick={() => {
                if (!current || !note) return
                close()
                compareStore.getState().open(note.id, {
                  label: `Version from ${midSentence(current.label)}`,
                  text: current.content,
                })
              }}
              className="rounded-md border border-border px-3 py-1.5 text-ui-12.5 text-fg hover:bg-bg-hover disabled:opacity-40 max-sm:min-h-11"
            >
              Compare with now
            </button>
            <button
              type="button"
              disabled={!current || current.at === null || !editable}
              aria-describedby={note?.pad && !editable ? 'history-pad' : undefined}
              onClick={restore}
              className="rounded-md bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg disabled:opacity-40 max-sm:min-h-11"
            >
              Restore this version
            </button>
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

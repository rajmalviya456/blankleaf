/**
 * Mirrors the app store into IndexedDB.
 *
 * - Note edits: debounced per note (default 300ms), saved with a rev check.
 * - Session + settings: debounced (default 1000ms), saved with the time. Only the settings
 *   changed here are saved, over what's stored, so another window's changes stay.
 * - Everything pending is flushed on page hide, tab switch and tab close.
 * - A note that disappears from the store was either trashed (→ purge + tombstone) or
 *   an empty untitled tab (→ hard delete). See the contract at the top of store.ts.
 * - A note whose `rev` changed came from a save or another window, not an edit: no save.
 * - Write errors keep the text in memory, show "Not saved" and retry with backoff.
 */
import type { StoreApi } from 'zustand'
import type { BlankleafDB, KvRow } from '../db/db'
import { hardDeleteNote, purgeNote, saveNote } from '../db/notesRepo'
import type { Note, Settings } from '../domain/types'
import { createDebouncedWriter } from '../lib/debouncedWriter'
import { savingWorksAgain, toastUntilSaved } from '../ui/toast'
import { clearJournal, writeJournal } from './journal'
import type { AppState, AppStore } from './store'

type NoteOp = 'save' | 'hard-delete' | 'purge'
type ConflictListener = (local: Note, current: Note) => void

/** A write that reached IndexedDB (used to notify other windows). */
export type WriteEvent =
  { t: 'note'; id: string; rev: number } | { t: 'deleted'; id: string } | { t: 'settings' }
type WriteListener = (e: WriteEvent) => void

/**
 * The session and settings rows keep when they were saved, so a journal replayed later never
 * puts older ones back over them (see bootstrap.ts). Rows saved before this was kept have none.
 */
export interface TimedRow extends KvRow {
  at?: number
}

/**
 * Unsaved work this window opened with: journaled at the last close, and a full disk kept it out
 * of storage at start (see bootstrap). It's saved like any change made here.
 */
export interface Unsaved {
  /** Notes shown as journaled, with the rev that's stored. */
  notes: string[]
  /** When the session and the settings shown were changed, if they're journaled ones (else 0). */
  sessionAt: number
  settingsAt: number
  /** The settings as stored: any shown that differ are still to save. */
  savedSettings: Settings
  /** Journals still holding it, to remove once everything is saved. */
  journals: string[]
}

export interface PersistenceOptions {
  contentDelay?: number
  sessionDelay?: number
  /** First retry delay after a failed write; doubles up to 10s. */
  retryBaseMs?: number
  target?: Window
  now?: () => number
  /** Return false to skip writing the session (used by multi-window sync). */
  shouldPersistSession?: () => boolean
  unsaved?: Unsaved
}

export interface Persistence {
  flush(): Promise<void>
  stop(): void
  onConflict(cb: ConflictListener): () => void
  onWrite(cb: WriteListener): () => void
  hasPendingFor(id: string): boolean
  /** Tell persistence a note now matches the DB at `rev` (e.g. applied from another window). */
  markSynced(id: string, rev: number): void
  /** Settings changed here and not saved yet: queued, in flight, or failed and awaiting retry. */
  unsavedSettings(): (keyof Settings)[]
  /** Tell persistence these settings came from the DB (sent by another window): no save. */
  markSettingsSynced(values: Partial<Settings>): void
  /** Write the tab session now (e.g. this window just became the session owner). */
  saveSession(): Promise<void>
  /** Journal what isn't saved yet, now rather than at page hide: a crash then can't lose it. */
  journal(): void
  /**
   * Notes the guard returns false for aren't saved from this window: another one saves them
   * (a live pad's note, saved by the tab that holds the pad). Asked when a change comes and again
   * when the write is due. Deleting a note for good still goes through.
   */
  setWriteGuard(guard: (noteId: string) => boolean): void
}

const MAX_RETRY_MS = 10_000

/**
 * The browser's own quota error in what a write threw, if that's what it was. Dexie wraps it: in
 * its own error of that name, or (Chrome, when a full disk aborts the transaction at commit) in
 * an AbortError. Either way the browser's is the innermost.
 */
function quotaError(e: unknown): { message?: string } | null {
  let found: { message?: string } | null = null
  // Not `instanceof Error`: a DOMException from another realm isn't one.
  for (let x = e, depth = 0; x && typeof x === 'object' && depth < 5; depth++) {
    const err = x as { name?: unknown; message?: string; inner?: unknown }
    if (err.name === 'QuotaExceededError') found = err
    x = err.inner
  }
  return found
}

/** What the person reads about a failed save: never the browser's own words (those are logged). */
function describeError(e: unknown): string {
  if (quotaError(e))
    return 'This browser’s storage is full. Back up, then delete notes you don’t need.'
  return 'Your latest changes couldn’t be saved.'
}

export function startPersistence(
  store: StoreApi<AppStore>,
  db: BlankleafDB,
  opts: PersistenceOptions = {},
): Persistence {
  const {
    contentDelay = 300,
    sessionDelay = 1000,
    retryBaseMs = 1000,
    target = window,
    now = Date.now,
    shouldPersistSession = () => true,
    unsaved,
  } = opts

  const knownRev = new Map<string, number>()
  let mayWrite: (noteId: string) => boolean = () => true
  for (const n of Object.values(store.getState().notes)) knownRev.set(n.id, n.rev)

  const conflictListeners = new Set<ConflictListener>()
  const writeListeners = new Set<WriteListener>()
  const emit = (e: WriteEvent) => writeListeners.forEach((cb) => cb(e))
  // Writes that failed and are waiting for a retry, keyed per note / per meta record, with
  // the operation to retry. While any remain, the status stays "Not saved".
  const failed = new Map<
    string,
    { kind: 'note'; id: string; op: NoteOp } | { kind: 'meta'; key: string }
  >()
  let attempts = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const noteKey = (id: string) => `note:${id}`

  const s = () => store.getState()

  let journaled = false
  // Other journals holding what this window opened with unsaved: they go once it's all saved.
  let heldBy = unsaved?.journals ?? []
  // When the session and settings last changed in this window, for the journal (0: not yet).
  let sessionAt = unsaved?.sessionAt ?? 0
  let settingsAt = unsaved?.settingsAt ?? 0
  // The settings as this window last knew them stored. Any that differ were changed here: only
  // those are saved, over what's stored, so another window's changes in the meantime stay.
  let savedSettings: Settings = { ...(unsaved?.savedSettings ?? s().settings) }
  const unsavedSettings = () =>
    (Object.keys(s().settings) as (keyof Settings)[]).filter(
      (k) => s().settings[k] !== savedSettings[k],
    )

  /** Once nothing is queued, in flight or failed, show "Saved" (deferred past the writer's bookkeeping). */
  const settle = () =>
    setTimeout(() => {
      if (failed.size || anyPending()) return
      if (journaled) {
        clearJournal()
        journaled = false
      }
      for (const key of heldBy) clearJournal(key)
      heldBy = []
      if (s().ui.saveStatus !== 'saved') {
        s().setSaveStatus('saved')
        // "Couldn’t save" and the like are out of date.
        savingWorksAgain()
      }
    }, 0)

  const markOk = (key: string) => {
    failed.delete(key)
    if (!failed.size) attempts = 0
    settle()
  }

  const scheduleRetry = () => {
    clearTimeout(retryTimer)
    const delay = Math.min(retryBaseMs * 2 ** Math.max(0, attempts - 1), MAX_RETRY_MS)
    retryTimer = setTimeout(() => {
      for (const f of failed.values()) {
        if (f.kind === 'meta') meta.schedule(f.key, null)
        else if (f.op !== 'save' || s().notes[f.id]) notes.schedule(f.id, f.op)
        else failed.delete(noteKey(f.id))
      }
    }, delay)
  }

  const markFailed = (
    key: string,
    entry: { kind: 'note'; id: string; op: NoteOp } | { kind: 'meta'; key: string },
    e: unknown,
  ) => {
    const firstInEpisode = failed.size === 0
    failed.set(key, entry)
    attempts++
    console.error('Blankleaf: save failed', e)
    s().setSaveStatus('error', describeError(e))
    if (firstInEpisode) {
      // One at a time, however often saving fails and works again.
      toastUntilSaved(
        'save-error',
        'Couldn’t save to browser storage. Your text is kept in this tab.',
        {
          tone: 'error',
          durationMs: 0,
          action: {
            label: 'Back up now',
            // Lazy import keeps the store layer free of a static dependency on features.
            run: () => void import('../features/backup/actions').then((m) => m.exportAll()),
          },
        },
      )
    }
    scheduleRetry()
  }

  const writeNote = async (id: string, op: NoteOp) => {
    try {
      if (op === 'hard-delete') {
        await hardDeleteNote(db, id)
        knownRev.delete(id)
        emit({ t: 'deleted', id })
      } else if (op === 'purge') {
        await purgeNote(db, id, now())
        knownRev.delete(id)
        emit({ t: 'deleted', id })
      } else {
        const note = s().notes[id]
        if (!note || !mayWrite(id)) return
        const res = await saveNote(db, note, knownRev.get(id) ?? 0)
        if (res.ok) {
          knownRev.set(id, res.rev)
          emit({ t: 'note', id, rev: res.rev })
          const latest = s().notes[id]
          if (latest && latest.rev !== res.rev) {
            store.setState({ notes: { ...s().notes, [id]: { ...latest, rev: res.rev } } })
          }
        } else {
          // Report the newest local text (the user may have typed while the save was in flight).
          const latest = s().notes[id] ?? note
          if (conflictListeners.size) conflictListeners.forEach((cb) => cb(latest, res.current))
          else {
            // No sync handler yet: keep this window's text (never drop what the user typed).
            knownRev.set(id, res.current.rev)
            notes.schedule(id, 'save')
          }
        }
      }
      markOk(noteKey(id))
    } catch (e) {
      markFailed(noteKey(id), { kind: 'note', id, op }, e)
    }
  }

  const writeMeta = async (key: string) => {
    try {
      if (key === 'session') {
        // Another window saves the tab session now: this one has nothing left to save.
        if (shouldPersistSession()) {
          const row: TimedRow = { key: 'session', value: s().session, at: now() }
          await db.kv.put(row)
        }
      } else {
        const local = s().settings
        const mine = Object.fromEntries(
          unsavedSettings().map((k) => [k, local[k]]),
        ) as Partial<Settings>
        if (Object.keys(mine).length) {
          await db.transaction('rw', db.kv, async () => {
            const stored = (await db.kv.get('settings'))?.value as Partial<Settings> | undefined
            // Ones never saved yet are saved as they are here.
            const value = { ...local, ...stored, ...mine }
            const row: TimedRow = { key: 'settings', value, at: now() }
            await db.kv.put(row)
          })
          savedSettings = { ...savedSettings, ...mine }
          emit({ t: 'settings' })
        }
      }
      markOk(`meta:${key}`)
    } catch (e) {
      markFailed(`meta:${key}`, { kind: 'meta', key }, e)
    }
  }

  const notes = createDebouncedWriter<NoteOp>(writeNote, contentDelay)
  const meta = createDebouncedWriter<null>((k) => writeMeta(k), sessionDelay)
  const anyPending = () => notes.hasPending() || meta.hasPending()
  /** Unsaved local changes for this note: queued, in flight, or failed and awaiting retry. */
  const hasPendingFor = (id: string) => notes.hasPending(id) || failed.has(noteKey(id))

  const flush = async () => {
    await Promise.all([notes.flush(), meta.flush()])
  }

  const markSaving = () => {
    if (s().ui.saveStatus === 'saved') s().setSaveStatus('saving')
  }

  /** How many notes the store held at the last change. */
  let held = Object.keys(s().notes).length
  const onChange = (next: AppState, prev: AppState) => {
    let flushNow = false

    if (next.notes !== prev.notes) {
      // A plain loop, as each keystroke comes here: no list of every note made each time.
      let kept = 0
      let count = 0
      for (const id in next.notes) {
        const note = next.notes[id]
        const before = prev.notes[id]
        count++
        if (before) kept++
        if (before === note) continue
        if (before && before.rev !== note.rev) {
          knownRev.set(id, Math.max(knownRev.get(id) ?? 0, note.rev))
          continue
        }
        if (!before && note.rev > 0) {
          // Arrived from storage (another window), not typed here.
          knownRev.set(id, note.rev)
          continue
        }
        // Same rev, new object → an edit. A brand-new blank note waits until it has content.
        if (!before && note.content === '' && note.title === null && !note.locked) continue
        if (!mayWrite(id)) continue
        notes.schedule(id, 'save')
        markSaving()
      }
      // Notes left only if fewer of them are still here than there were.
      if (kept < held)
        for (const id in prev.notes) {
          const before = prev.notes[id]
          if (next.notes[id]) continue
          notes.cancel(id)
          if (!knownRev.get(id)) continue // never stored, nothing to delete
          notes.schedule(id, before.deletedAt !== null ? 'purge' : 'hard-delete')
          flushNow = true
        }
      held = count
    }

    if (next.session !== prev.session) {
      sessionAt = now()
      meta.schedule('session', null)
      if (next.session.activeTabId !== prev.session.activeTabId) flushNow = true
      if (next.session.openTabIds.length < prev.session.openTabIds.length) flushNow = true
    }
    if (next.settings !== prev.settings) {
      const changed = (k: keyof Settings) =>
        next.settings[k] !== prev.settings[k] && next.settings[k] !== savedSettings[k]
      // Settings sent from another window are stored already: those aren't saved again.
      if ((Object.keys(next.settings) as (keyof Settings)[]).some(changed)) {
        settingsAt = now()
        meta.schedule('settings', null)
      }
    }

    if (flushNow) void notes.flush()
  }

  const unsubscribe = store.subscribe(onChange)

  /** Synchronous safety net: IndexedDB may not finish before the page is gone. */
  const journalUnsaved = () => {
    // All data was cleared under this window (see bootstrap): nothing it holds is kept.
    if (db.hasBeenClosed()) return
    const dirty = Object.values(s().notes).filter((n) => hasPendingFor(n.id))
    journaled = writeJournal({
      at: now(),
      notes: dirty,
      session: shouldPersistSession() ? s().session : undefined,
      sessionAt,
      settings: s().settings,
      settingsAt,
    })
  }

  const onHide = () => {
    journalUnsaved()
    void flush().then(settle)
  }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') onHide()
  }
  const onFocus = () => {
    meta.schedule('session', null)
    void meta.flush()
  }
  target.addEventListener('pagehide', onHide)
  target.addEventListener('focus', onFocus)
  target.document.addEventListener('visibilitychange', onVisibility)

  // What this window opened with unsaved: saved like a change made here.
  if (unsaved) {
    for (const id of unsaved.notes) if (s().notes[id]) notes.schedule(id, 'save')
    if (unsaved.sessionAt) meta.schedule('session', null)
    if (unsavedSettings().length) meta.schedule('settings', null)
    if (anyPending()) markSaving()
  }

  return {
    flush,
    stop() {
      unsubscribe()
      clearTimeout(retryTimer)
      notes.dispose()
      meta.dispose()
      target.removeEventListener('pagehide', onHide)
      target.removeEventListener('focus', onFocus)
      target.document.removeEventListener('visibilitychange', onVisibility)
    },
    onConflict(cb) {
      conflictListeners.add(cb)
      return () => conflictListeners.delete(cb)
    },
    onWrite(cb) {
      writeListeners.add(cb)
      return () => writeListeners.delete(cb)
    },
    hasPendingFor,
    unsavedSettings,
    async saveSession() {
      meta.schedule('session', null)
      await meta.flush()
    },
    markSynced(id, rev) {
      knownRev.set(id, rev)
      notes.cancel(id)
      failed.delete(noteKey(id))
    },
    markSettingsSynced(values) {
      savedSettings = { ...savedSettings, ...values }
    },
    journal: journalUnsaved,
    setWriteGuard(guard) {
      mayWrite = guard
    },
  }
}

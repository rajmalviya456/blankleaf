/**
 * Keeps several open Blankleaf windows/tabs consistent via BroadcastChannel.
 *
 * - After any successful write, persistence tells us; we announce it to other windows.
 * - A window that receives a note change reloads it from IndexedDB — unless it has unsaved
 *   edits to that note, in which case its next save hits a rev conflict instead.
 * - A rev conflict never drops text: the other window's version stays in the note and this
 *   window's text is saved as a new "(conflict copy)" note, or as a note of its own when the
 *   other window moved the note to Trash.
 * - Settings work the same way one by one, minus the copy: a window keeps the ones it changed
 *   and hasn't saved yet, takes in the rest, and saves only its own changes.
 */
import type { StoreApi } from 'zustand'
import type { BlankleafDB } from '../../db/db'
import { mergeSettings } from '../../domain/defaults'
import { displayTitle } from '../../domain/title'
import type { Note, Settings } from '../../domain/types'
import type { Persistence, WriteEvent } from '../../store/persistence'
import { copyForEdits, type AppStore } from '../../store/store'
import { toast } from '../../ui/toast'

export type SyncMsg = (
  | WriteEvent
  | { t: 'active' }
  /** A window opened in the background, asking whether one in use has the tab session. */
  | { t: 'hello' }
  | { t: 'cleared' }
) & { from: string }

/** The slice of BroadcastChannel we use (lets tests pass an in-memory stand-in). */
export interface SyncChannel {
  onmessage: ((e: MessageEvent) => void) | null
  postMessage(data: unknown): void
  close(): void
}

export const CHANNEL_NAME = 'blankleaf'

/** Keep the other window's version in the note and save ours as a new note next to it. */
export function resolveConflict(
  store: StoreApi<AppStore>,
  local: Note,
  current: Note,
  _now: number = Date.now(),
): string {
  const s = store.getState()
  s.applyRemoteNote(current)
  if (s.session.openTabIds.includes(current.id)) s.setActive(current.id)
  const copy = copyForEdits(local, current)
  // Locked in another window: a readable copy of the text would undo the lock.
  if (!copy) {
    toast('This note was locked in another window. Your last edit here wasn’t kept.', {
      tone: 'warn',
    })
    return current.id
  }
  const copyId = store.getState().newNote(copy)
  toast(
    current.deletedAt !== null && local.deletedAt === null
      ? 'Moved to Trash in another window — your edits were saved as a new note.'
      : 'Edited in another window — your version was saved as a copy.',
    { tone: 'warn' },
  )
  return copyId
}

export interface Sync {
  stop(): void
  /** True if this window should save the shared tab session (the one used most recently). */
  ownsSession(): boolean
  /** Make this window the session owner and tell the others. */
  claimSession(): void
  /** Tell other windows all data is being erased so they stop saving and reload. */
  announceCleared(): void
  /** Tell other windows about writes made before sync started (the journal replay at start). */
  announceWrites(events: WriteEvent[]): void
}

export function startSync(
  store: StoreApi<AppStore>,
  db: BlankleafDB,
  persistence: Persistence,
  channel: SyncChannel = new BroadcastChannel(CHANNEL_NAME),
  target: Window = window,
  reload: () => void = () => location.reload(),
): Sync {
  const self = crypto.randomUUID()
  let stopped = false
  const s = () => store.getState()

  // Session ownership: the latest window to be used wins (opened in front, focused, or brought
  // to the front). One opened in the background has it only if no other window answers that it
  // has it. A lone window owns it.
  let selfActiveAt = Date.now()
  let otherActiveAt = 0
  const ownsSession = () => selfActiveAt > otherActiveAt
  const claimSession = () => {
    if (stopped) return
    selfActiveAt = Math.max(Date.now(), otherActiveAt + 1)
    channel.postMessage({ t: 'active', from: self } satisfies SyncMsg)
    void persistence.saveSession()
  }
  const page = target.document
  const onFocus = () => claimSession()
  const onVisibility = () => {
    if (page.visibilityState === 'visible') claimSession()
  }
  target.addEventListener('focus', onFocus)
  page.addEventListener('visibilitychange', onVisibility)

  const offWrite = persistence.onWrite((e) => {
    if (!stopped) channel.postMessage({ ...e, from: self } satisfies SyncMsg)
  })

  const offConflict = persistence.onConflict((local, current) => {
    persistence.markSynced(current.id, current.rev)
    resolveConflict(store, local, current)
  })

  const applyNote = async (id: string) => {
    if (persistence.hasPendingFor(id)) return
    const stored = await db.notes.get(id)
    if (!stored || persistence.hasPendingFor(id)) return
    const local = s().notes[id]
    if (local && local.rev >= stored.rev) return
    persistence.markSynced(id, stored.rev)
    const { openTabIds, splitNoteId } = s().session
    const closes =
      local?.deletedAt === null &&
      stored.deletedAt !== null &&
      (openTabIds.includes(id) || splitNoteId === id)
    s().applyRemoteNote(stored)
    // A tab that closes by itself would look like a fault: say why it went.
    if (closes) toast(`“${displayTitle(stored)}” was moved to Trash in another window.`)
  }

  const applyDelete = (id: string) => {
    if (!s().notes[id] || persistence.hasPendingFor(id)) return
    persistence.markSynced(id, 0)
    s().removeRemoteNote(id)
  }

  // Like notes: settings changed here and not saved yet win, and their save reaches the others.
  // Every other one takes the stored value, so changes made at once in two windows both stay.
  const applySettings = async () => {
    const row = await db.kv.get('settings')
    const stored = mergeSettings(row?.value as Partial<Settings> | undefined)
    const mine = persistence.unsavedSettings()
    const current = s().settings
    const patch = Object.fromEntries(
      (Object.keys(stored) as (keyof Settings)[])
        .filter((k) => stored[k] !== current[k] && !mine.includes(k))
        .map((k) => [k, stored[k]]),
    ) as Partial<Settings>
    if (!Object.keys(patch).length) return
    // Already stored, and marked so before it's applied: saving it back as a change made here
    // could land over a newer one from another window.
    persistence.markSettingsSynced(patch)
    s().updateSettings(patch)
  }

  channel.onmessage = (e: MessageEvent) => {
    const msg = e.data as SyncMsg
    // Closed for good once all data is cleared (here, or under this window): nothing to take in.
    if (stopped || db.hasBeenClosed() || !msg || msg.from === self) return
    if (msg.t === 'cleared') {
      // Another window is erasing everything: stop writing at once so nothing comes back.
      stopped = true
      persistence.stop()
      reload()
      return
    }
    if (msg.t === 'active') otherActiveAt = Math.max(Date.now(), selfActiveAt + 1)
    else if (msg.t === 'hello') {
      // A window opened behind this one: if this one has the session, it keeps it.
      if (ownsSession()) channel.postMessage({ t: 'active', from: self } satisfies SyncMsg)
    } else if (msg.t === 'note') void applyNote(msg.id)
    else if (msg.t === 'deleted') applyDelete(msg.id)
    else if (msg.t === 'settings') void applySettings()
  }

  // Opened in front, it's the one in use; opened behind, it asks.
  const inUse = page.visibilityState === 'visible' && page.hasFocus()
  channel.postMessage({ t: inUse ? 'active' : 'hello', from: self } satisfies SyncMsg)

  return {
    ownsSession,
    claimSession,
    announceCleared() {
      channel.postMessage({ t: 'cleared', from: self } satisfies SyncMsg)
    },
    announceWrites(events) {
      for (const e of events) channel.postMessage({ ...e, from: self } satisfies SyncMsg)
    },
    stop() {
      stopped = true
      target.removeEventListener('focus', onFocus)
      page.removeEventListener('visibilitychange', onVisibility)
      offWrite()
      offConflict()
      channel.onmessage = null
      channel.close()
    },
  }
}

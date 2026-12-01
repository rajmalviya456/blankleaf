/** Locks a note: replaces its text with encrypted data and removes every plain copy. */
import type { StoreApi } from 'zustand'
import { deleteVersions } from '../../db/versionsRepo'
import { keptTitle, LOCKED_TITLE } from '../../domain/locked'
import { flushStorage, getActiveDb, hasUnsavedChanges, journalNow } from '../../store/dataReset'
import { scrubJournals } from '../../store/journal'
import { getStore, type AppStore } from '../../store/store'
import { backupToFolderNow } from '../backup/folderBackup'
import { forgetState } from '../editor/historyCache'
import { getShareHost } from '../share/shareStore'
import { newLockKey, seal } from './lockCrypto'
import { lockStore } from './lockStore'

export { keptTitle, LOCKED_TITLE }

/** Locked notes with earlier versions or share links still to remove. */
const leftovers = new Set<string>()
let watching: { store: StoreApi<AppStore>; stop(): void } | null = null

/** While anything is left, each save that goes through tries again. */
function retryAfterSaves() {
  const store = getStore()
  if (watching && (!leftovers.size || watching.store !== store)) {
    watching.stop()
    watching = null
  }
  if (!leftovers.size || watching) return
  const stop = store.subscribe((s, prev) => {
    if (s.ui.saveStatus === 'saved' && prev.ui.saveStatus !== 'saved') void removeLeftovers([])
  })
  watching = { store, stop }
}

/**
 * Copies of a locked note's text that couldn't be removed yet. 'note': the note as stored, still
 * readable, as the locked copy couldn't be saved over it (storage full); saving it is tried again.
 */
export type Leftover = 'note' | 'versions' | 'links'

/**
 * Delete these locked notes' earlier versions and stop their share links, and anything left
 * from before. Returns what couldn't go yet (storage full, say): that's tried again after the
 * next save, and when the note is next shown.
 */
export async function removeLeftovers(ids: string[]): Promise<Leftover[]> {
  const notes = getStore().getState().notes
  for (const id of ids) leftovers.add(id)
  // A note that's been unlocked, or deleted, needs nothing more.
  for (const id of leftovers) if (!notes[id]?.locked) leftovers.delete(id)
  const todo = [...leftovers]
  const left = new Set<Leftover>()
  const failed = (what: 'versions' | 'links', e: unknown) => {
    left.add(what)
    const named = what === 'links' ? 'share links' : 'earlier versions'
    console.error(`Blankleaf: could not remove a locked note’s ${named}`, e)
  }
  const db = getActiveDb()
  if (db && todo.length) await deleteVersions(db, todo).catch((e) => failed('versions', e))
  const host = getShareHost()
  if (host) {
    // Read from storage first: at start the host knows of no shares until its code has loaded
    // and read them, and those would go on being served. Failing that, it's tried again later.
    await host.refresh().catch((e: unknown) => failed('links', e))
    const stops = host
      .active()
      .filter((s) => todo.includes(s.noteId))
      .map((s) => host.stop(s.id))
    for (const r of await Promise.allSettled(stops))
      if (r.status === 'rejected') failed('links', r.reason)
  }
  if (!left.size) for (const id of todo) leftovers.delete(id)
  retryAfterSaves()
  return [...left]
}

/**
 * What locking did, and what it couldn't remove yet (see removeLeftovers). 'cancelled':
 * nothing, as the dialog was closed meanwhile or the note is gone. 'already': it was locked by
 * then (in another window, say).
 */
export interface LockResult {
  outcome: 'locked' | 'already' | 'cancelled'
  left: Leftover[]
}

/** Throws only if the note couldn't be locked, and then its text is as it was. */
export async function lockNote(id: string, password: string): Promise<LockResult> {
  const cancelled = () => lockStore.getState().noteId !== id
  const current = () => getStore().getState().notes[id]
  const nothing: LockResult = { outcome: 'cancelled', left: [] }
  // Locked by now: all that's left to do is what the lock may not have finished.
  const already = async (): Promise<LockResult> => ({
    outcome: 'already',
    left: await removeLeftovers([id]),
  })
  if (current()?.locked) return already()
  // Others edit a live pad note: it's stopped (or left) first, as the Lock dialog asks.
  const refuseLivePad = () => {
    if (current()?.pad?.state === 'live') throw new Error('A live pad note can’t be locked.')
  }
  refuseLivePad()
  const lock = await newLockKey(password, id)
  const note = current()
  if (note?.locked) return already()
  if (!note || cancelled()) return nothing
  // Key derivation takes a moment: seal whatever the note says by the time it's done.
  const sealed = await seal(lock, note.content)
  const latest = current()
  if (latest?.locked) return already()
  if (!latest || cancelled()) return nothing
  const final = latest.content === note.content ? sealed : await seal(lock, latest.content)
  if (current()?.locked) return already()
  if (cancelled()) return nothing
  refuseLivePad()
  // A title made from the text would give that text away, so only a typed one stays.
  getStore()
    .getState()
    .applyLock(id, final, keptTitle(latest) ?? LOCKED_TITLE)
  // Locked from here on. The rest takes away copies of the text: a problem there can't undo the
  // lock, so it mustn't read as a lock that failed.
  forgetState(id)
  scrubJournals(id)
  await flushStorage().catch((e: unknown) =>
    console.error('Blankleaf: could not save the locked note', e),
  )
  // Not stored (storage full): journaled at once, so the next start opens it locked, even after a
  // crash. Until it's stored, the copy stored, if any, is the readable one.
  const unsaved = hasUnsavedChanges(id)
  if (unsaved) journalNow()
  const db = getActiveDb()
  const readable =
    unsaved &&
    !!db &&
    (await db.notes.get(id).then(
      (stored) => !!stored && !stored.locked,
      () => true,
    ))
  const left = await removeLeftovers([id])
  // The backup folder's copies go now too, not with the next save half a minute on.
  void backupToFolderNow()
  return { outcome: 'locked', left: readable ? ['note', ...left] : left }
}

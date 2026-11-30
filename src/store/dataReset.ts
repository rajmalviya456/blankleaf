import type { BlankleafDB } from '../db/db'
import { clearAllJournals } from './journal'
import type { Persistence } from './persistence'

/** Handles to the live storage, registered once at startup (main.tsx). */
let activeDb: BlankleafDB | null = null
let activePersistence: Persistence | null = null
let announceCleared: (() => void) | null = null
let stopMemoryJournal: (() => void) | null = null

export function registerStorage(
  db: BlankleafDB | null,
  persistence: Persistence | null,
  announce: (() => void) | null = null,
): void {
  activeDb = db
  activePersistence = persistence
  announceCleared = announce
}

/** Without IndexedDB the notes live in a localStorage journal; this stops it (main.tsx). */
export function registerMemoryJournal(stop: (() => void) | null): void {
  stopMemoryJournal = stop
}

export function getActiveDb(): BlankleafDB | null {
  return activeDb
}

/** Write everything pending to storage now. */
export const flushStorage = async (): Promise<void> => activePersistence?.flush()

/**
 * Every key the app keeps in local and session storage starts with one of these: the theme for
 * the first paint, the personal dictionary, unsaved-work journals, dismissed hints and the like.
 * The old name's keys move to the new one on the next start, so they go too.
 */
const KEY_PREFIXES = ['blankleaf:', 'notepadz:']

/** Remove the app's keys, and only those: other sites can share this origin (GitHub Pages). */
function clearAppKeys(): void {
  for (const area of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[area]
      const keys: string[] = []
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (key && KEY_PREFIXES.some((p) => key.startsWith(p))) keys.push(key)
      }
      for (const key of keys) storage.removeItem(key)
    } catch {
      // Storage blocked: nothing was kept there.
    }
  }
}

/**
 * Set from the start of Clear all data until its last key is gone. A window opening meanwhile
 * (another one reloading at once, say) waits for it: opened before the notes are deleted, it
 * would load them and save them again.
 */
const CLEARING_KEY = 'blankleaf:clearing'
/** A window that stopped mid-clear (closed, crashed) holds the others up no longer than this. */
const CLEARING_MAX_MS = 10_000

/** Wait while another window clears all data (see bootstrap). */
export async function clearingDone(): Promise<void> {
  for (;;) {
    let since = 0
    try {
      since = Number(localStorage.getItem(CLEARING_KEY)) || 0
    } catch {
      // Storage blocked: no window could have said so.
    }
    if (!since || Date.now() - since > CLEARING_MAX_MS) return
    await new Promise((r) => setTimeout(r, 50))
  }
}

/**
 * Permanently erase every note, the session and settings, then reload.
 * Persistence is stopped first so page-hide doesn't journal the old session back.
 */
export async function clearAllData(reload: () => void = () => location.reload()): Promise<void> {
  try {
    localStorage.setItem(CLEARING_KEY, String(Date.now()))
  } catch {
    // Storage blocked: windows still stop once the database is gone (see bootstrap).
  }
  // Other windows stop saving and reload; a window that misses this stops when the database is
  // deleted under it.
  announceCleared?.()
  activePersistence?.stop()
  activePersistence = null
  // Without IndexedDB, the journal would save every note again as the page unloads.
  stopMemoryJournal?.()
  stopMemoryJournal = null
  if (activeDb) {
    await activeDb.delete()
    activeDb = null
  }
  clearAllJournals()
  // The reload then paints the system theme and opens as a first visit, with no old words.
  clearAppKeys()
  reload()
}

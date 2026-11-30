import type { BlankleafDB } from '../db/db'
import { toast } from '../ui/toast'
import { clearAllJournals } from './journal'
import type { Persistence } from './persistence'
import { getStore } from './store'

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

/** This note has changes not stored yet: waiting, being written, or failed and to be tried again. */
export const hasUnsavedChanges = (id: string): boolean =>
  activePersistence?.hasPendingFor(id) ?? false

/** Journal what isn't stored yet now, not at page hide: even a crash can't lose it then. */
export const journalNow = (): void => activePersistence?.journal()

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

/** A window is clearing all data now (this one, or another). */
export function clearing(): boolean {
  let since = 0
  try {
    since = Number(localStorage.getItem(CLEARING_KEY)) || 0
  } catch {
    // Storage blocked: no window could have said so.
  }
  return !!since && Date.now() - since <= CLEARING_MAX_MS
}

/** Wait while another window clears all data (see bootstrap). */
export async function clearingDone(): Promise<void> {
  while (clearing()) await new Promise((r) => setTimeout(r, 50))
}

/**
 * The browser cleared this site's data under the window, not Clear all data (see bootstrap):
 * the database isn't opened again, and nothing more is saved. The notes on screen are the only
 * copy left, so the window says so, and offers to export them.
 */
export function storageCleared(exportNow: () => void): void {
  activePersistence?.stop()
  activePersistence = null
  activeDb = null
  getStore()
    .getState()
    .setSaveStatus('error', 'This browser’s storage was cleared, so changes here aren’t saved.')
  toast(
    'This browser’s storage was cleared, so the notes in this window are no longer saved. Export them to keep them, or reload to start over.',
    {
      tone: 'error',
      durationMs: 0,
      action: {
        label: 'Export now',
        // Passed in: backups load this module, and loading them from here would go round in a
        // circle that splits the start-up code into small, worse-compressed files.
        run: exportNow,
      },
    },
  )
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

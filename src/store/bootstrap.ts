import { lastEdited } from '../domain/edited'
import { plainLineBreaks } from '../domain/lineEndings'
import { keptTitle, LOCKED_TITLE } from '../domain/locked'
import { openDb, SCHEMA_VERSION, type Meta, type BlankleafDB } from '../db/db'
import { loadAll, purgeExpiredTrash, putKv, saveNote, type LoadedData } from '../db/notesRepo'
import {
  carryOverSpellcheck,
  DEFAULT_SETTINGS,
  emptySession,
  mergeSettings,
  newNoteDraft,
  WELCOME_CONTENT,
} from '../domain/defaults'
import type { Note, Session, Settings } from '../domain/types'
import { toast } from '../ui/toast'
import { clearing, clearingDone, storageCleared } from './dataReset'
import { clearJournal, journalKey, readAllJournals, writeJournal, type Journal } from './journal'
import type { TimedRow, Unsaved, WriteEvent } from './persistence'
import { copyForEdits, type AppState } from './store'

export interface InitialState {
  state: Pick<AppState, 'notes' | 'session' | 'settings'>
  meta: Meta
  tombstoneIds: string[]
  firstRun: boolean
  /** What the journal replay wrote: windows already open take it in (see Sync.announceWrites). */
  replayed: WriteEvent[]
  /** What it couldn't store (a full disk): in `state`, for persistence to save. */
  unsaved?: Unsaved
  /** How many stored notes couldn't be read (they're left as they are). */
  unreadable: number
}

const DEFAULT_META: Meta = {
  schemaVersion: SCHEMA_VERSION,
  lastBackupAt: null,
  welcomeShown: false,
}

/** Make a stored session safe against notes that were deleted, trashed or pinned elsewhere. */
function sanitizeSession(stored: Session | undefined, notes: Record<string, Note>): Session {
  const base = { ...emptySession(), ...stored }
  const live = (id: string) => notes[id] !== undefined && notes[id].deletedAt === null
  const open = [...new Set(base.openTabIds ?? [])].filter(live)
  for (const n of Object.values(notes))
    if (n.pinned && live(n.id) && !open.includes(n.id)) open.push(n.id)
  const openTabIds = [
    ...open.filter((id) => notes[id].pinned),
    ...open.filter((id) => !notes[id].pinned),
  ]
  const activeTabId =
    base.activeTabId && openTabIds.includes(base.activeTabId)
      ? base.activeTabId
      : (openTabIds[0] ?? null)
  const perTab = Object.fromEntries(
    Object.entries(base.perTab ?? {}).filter(([id]) => openTabIds.includes(id)),
  )
  return {
    ...base,
    openTabIds,
    activeTabId,
    perTab,
    closedStack: (base.closedStack ?? []).filter((id) => live(id) && !openTabIds.includes(id)),
    sidebar: { ...emptySession().sidebar, ...base.sidebar },
    splitNoteId: base.splitNoteId && live(base.splitNoteId) ? base.splitNoteId : null,
  }
}

/** The same words as the stored copy: nothing typed in this one is missing there. */
const sameWords = (a: Note, b: Note) =>
  plainLineBreaks(a.content) === plainLineBreaks(b.content) &&
  a.title === b.title &&
  a.locked?.data === b.locked?.data

/**
 * What replaying a journaled note stores over `current`: the note itself, a new note beside it
 * for words a copy saved since doesn't have, or nothing.
 */
function replayOf(n: Note, current: Note | undefined, now: number): Note | null {
  // Stored as it is (or newer) already.
  if (current && current.rev === n.rev && current.updatedAt >= n.updatedAt) return null
  if (!current || current.rev <= n.rev) return n
  // Saved since, by its window before it closed or by another one: words that aren't in it go
  // into a new note beside it.
  if (sameWords(current, n)) return null
  const copy = copyForEdits(n, current)
  return copy && { ...newNoteDraft(now, DEFAULT_SETTINGS), ...copy, editedAt: lastEdited(n) }
}

const sessionTime = (j: Journal) => j.sessionAt ?? j.at
const settingsTime = (j: Journal) => j.settingsAt ?? j.at

type Kept = { key: string; journal: Journal }

/**
 * Replay unsaved work journaled at the last page hide (see journal.ts). An edit made on the copy
 * still stored becomes the note. One made on an older copy, changed in another window since, is
 * saved as a new note beside it: words typed are never dropped. Returns what was written, for
 * the windows already open, and the journals that couldn't be stored (a full disk).
 */
async function replayJournal(
  db: BlankleafDB,
  now: number,
): Promise<{ written: WriteEvent[]; kept: Kept[] }> {
  const written: WriteEvent[] = []
  const kept: Kept[] = []
  for (const { key, journal: j } of readAllJournals()) {
    const wrote: WriteEvent[] = []
    try {
      await db.transaction('rw', [db.notes, db.kv, db.tombstones, db.versions], async () => {
        for (const n of j.notes) {
          if (await db.tombstones.get(n.id)) continue // deleted forever elsewhere
          const current = await db.notes.get(n.id)
          const next = replayOf(n, current, now)
          if (!next) continue
          const res = await saveNote(db, next, next === n ? (current?.rev ?? 0) : 0)
          if (res.ok) wrote.push({ t: 'note', id: next.id, rev: res.rev })
        }
        // Only over older ones: tabs or settings saved since don't go back to how they were here.
        const session = (await db.kv.get('session')) as TimedRow | undefined
        const settings = (await db.kv.get('settings')) as TimedRow | undefined
        if (j.session && sessionTime(j) > (session?.at ?? 0)) {
          const row: TimedRow = { key: 'session', value: j.session, at: sessionTime(j) }
          await db.kv.put(row)
        }
        if (settingsTime(j) > (settings?.at ?? 0)) {
          const row: TimedRow = { key: 'settings', value: j.settings, at: settingsTime(j) }
          await db.kv.put(row)
          wrote.push({ t: 'settings' })
        }
      })
      clearJournal(key) // only once its contents are safely in IndexedDB
      written.push(...wrote)
    } catch (e) {
      console.error('Blankleaf: could not replay unsaved work; this window saves it instead', e)
      kept.push({ key, journal: j })
    }
  }
  return { written, kept }
}

/**
 * What the journals that couldn't be stored would have stored, worked out as the replay does
 * (each over the ones before it), for this window to show and save instead.
 */
async function keptWork(db: BlankleafDB, kept: Kept[], data: LoadedData, now: number) {
  const stored = new Map(data.notes.map((n) => [n.id, n]))
  const gone = new Set(data.tombstoneIds)
  // Each note as the replay would have left it, for the journals after.
  const after = new Map<string, Note>()
  const notes = new Map<string, Note>()
  let sessionAt = ((await db.kv.get('session')) as TimedRow | undefined)?.at ?? 0
  let settingsAt = ((await db.kv.get('settings')) as TimedRow | undefined)?.at ?? 0
  let session: Session | undefined
  let settings: Partial<Settings> | undefined
  for (const { journal: j } of kept) {
    for (const n of j.notes) {
      if (gone.has(n.id)) continue
      const current = after.get(n.id) ?? stored.get(n.id)
      const next = replayOf(n, current, now)
      if (!next) continue
      const mine = next === n
      after.set(next.id, { ...next, rev: (mine ? (current?.rev ?? 0) : 0) + 1 })
      // With the rev that's stored: the one its save expects.
      notes.set(next.id, { ...next, rev: mine ? (stored.get(n.id)?.rev ?? 0) : 0 })
    }
    if (j.session && sessionTime(j) > sessionAt) {
      session = j.session
      sessionAt = sessionTime(j)
    }
    if (settingsTime(j) > settingsAt) {
      settings = j.settings
      settingsAt = settingsTime(j)
    }
  }
  return {
    notes: [...notes.values()],
    session,
    sessionAt: session ? sessionAt : 0,
    settings,
    settingsAt: settings ? settingsAt : 0,
  }
}

export async function loadInitialState(db: BlankleafDB, now: number): Promise<InitialState> {
  const { written: replayed, kept } = await replayJournal(db, now)
  // Housekeeping must never stand between the user and their notes.
  await purgeExpiredTrash(db, now).catch((e) =>
    console.error('Blankleaf: could not empty old Trash items', e),
  )
  const data = await loadAll(db)
  const toSettings = (stored: Partial<Settings> | undefined): Settings => ({
    ...mergeSettings(stored),
    spellcheck: carryOverSpellcheck(stored, data.notes),
  })
  const savedSettings = toSettings(data.settings)
  // Unsaved work storage had no room for just now: shown as it was typed, and saved from here.
  const held = kept.length ? await keptWork(db, kept, data, now) : null
  const settings = held?.settings ? toSettings(held.settings) : savedSettings
  const meta: Meta = { ...DEFAULT_META, ...data.meta }
  // A locked note keeps only a title the person typed. One made from its text and saved
  // before titles were marked (or by an older version) would leave its first line readable.
  const shown = (n: Note): Note => ({
    ...n,
    title: n.locked ? (keptTitle(n) ?? LOCKED_TITLE) : n.title,
    content: plainLineBreaks(n.content),
  })
  const notes: Record<string, Note> = Object.fromEntries(data.notes.map((n) => [n.id, shown(n)]))
  for (const n of held?.notes ?? []) notes[n.id] = shown(n)
  // A note shown as journaled is stored with its title when it's saved.
  const unsavedIds = new Set(held?.notes.map((n) => n.id))
  const retitled = data.notes
    .filter((n) => notes[n.id].title !== n.title && !unsavedIds.has(n.id))
    .map((n) => n.id)
  // Out of storage too, not just the screen; never in the way of the notes opening.
  await Promise.all(retitled.map((id) => db.notes.update(id, { title: LOCKED_TITLE }))).catch((e) =>
    console.error('Blankleaf: could not retitle locked notes', e),
  )
  let session = sanitizeSession(held?.session ?? data.session, notes)
  // Notes saved before the welcome flag existed: this person has been here before.
  if (!meta.welcomeShown && Object.keys(notes).length > 0) {
    meta.welcomeShown = true
    await putKv(db, 'meta', meta).catch((e) =>
      console.error('Blankleaf: could not save that the welcome was shown', e),
    )
  }
  const firstRun = !meta.welcomeShown

  if (session.openTabIds.length === 0) {
    let first = newNoteDraft(now, settings)
    if (!meta.welcomeShown) {
      first = {
        ...first,
        title: 'Welcome',
        content: WELCOME_CONTENT,
        mode: 'markdown',
        language: 'markdown',
      }
      meta.welcomeShown = true
      try {
        const res = await saveNote(db, first, 0)
        if (res.ok) first = { ...first, rev: res.rev }
        await putKv(db, 'meta', meta)
      } catch (e) {
        console.error('Blankleaf: could not save the Welcome note', e)
      }
    }
    notes[first.id] = first
    session = { ...session, openTabIds: [first.id], activeTabId: first.id }
    // The welcome note opens beside its preview, so the Markdown shows rendered straight away.
    if (first.content === WELCOME_CONTENT)
      session = {
        ...session,
        perTab: {
          ...session.perTab,
          [first.id]: { anchor: 0, head: 0, scrollTop: 0, previewMode: 'split' },
        },
      }
  }

  let unsaved: Unsaved | undefined
  if (held) {
    const nothing = !held.notes.length && !held.sessionAt && !held.settingsAt
    // This window's journal holds it from now (as without IndexedDB, see memoryState), so an
    // older copy can't come back over what's typed here. The ones it came from can go then.
    const moved =
      nothing ||
      writeJournal({
        at: now,
        notes: held.notes.map((n) => notes[n.id]),
        session,
        sessionAt: held.sessionAt,
        settings,
        settingsAt: held.settingsAt,
      })
    if (moved) for (const { key } of kept) if (key !== journalKey()) clearJournal(key)
    if (!nothing)
      unsaved = {
        notes: held.notes.map((n) => n.id),
        sessionAt: held.sessionAt,
        settingsAt: held.settingsAt,
        savedSettings,
        journals: moved ? [journalKey()] : kept.map((k) => k.key),
      }
  }

  return {
    state: { notes, session, settings },
    meta,
    tombstoneIds: data.tombstoneIds,
    firstRun,
    replayed,
    unsaved,
    unreadable: data.unreadable?.length ?? 0,
  }
}

export interface BootResult {
  state: InitialState['state']
  meta: Meta | null
  db: BlankleafDB | null
  error?: string
  /** The very first visit: the Welcome note is showing. */
  firstRun?: boolean
  replayed: InitialState['replayed']
  unsaved?: Unsaved
}

/**
 * Whether the database is still stored (null when that can't be told), found out without making
 * it again if it isn't: only a new one would need setting up.
 */
function stillStored(name: string): Promise<boolean | null> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest
    try {
      req = indexedDB.open(name)
    } catch {
      return resolve(null)
    }
    req.onupgradeneeded = () => {
      resolve(false)
      req.transaction?.abort()
    }
    req.onsuccess = () => {
      req.result.close()
      resolve(true)
    }
    req.onerror = (e) => {
      e.preventDefault()
      resolve(null)
    }
  })
}

/**
 * The browser closed the database under this window. Clearing the site's data does that, and
 * Dexie would then open it again on the next save, empty, with only that note: never. It's opened
 * again only if it's still there (a browser can drop the connection, as Safari does when its
 * storage restarts). Otherwise, as after Clear all data, nothing more is saved here.
 */
async function closedUnder(conn: BlankleafDB, reload: () => void): Promise<void> {
  conn.close({ disableAutoOpen: true })
  // Clear all data in another window: as when it deletes the database (above).
  if (clearing()) return reload()
  if ((await stillStored(conn.name)) === false)
    return storageCleared(
      () => void import('../features/backup/actions').then((m) => m.exportAll()),
    )
  await conn.open().catch((e: unknown) => console.error('Blankleaf: could not reopen storage', e))
}

/** Open storage and load the saved session; falls back to an in-memory session if storage fails. */
export async function bootstrap(
  now: number,
  open: () => BlankleafDB = openDb,
  reload: () => void = () => location.reload(),
): Promise<BootResult> {
  // Clear all data running in another window: opened now, this one would load the old notes.
  await clearingDone()
  let db: BlankleafDB | null = null
  try {
    const conn = open()
    db = conn
    // Clear all data in another window deletes the database under this one. Never let it be
    // opened again (Dexie would, on the next save) with the old notes still in this window:
    // start over, with nothing.
    conn.on('versionchange', (e) => {
      if (e.newVersion) return // a newer version updating it: Dexie's own handling
      conn.close({ disableAutoOpen: true })
      reload()
      return false
    })
    // The browser closing it under this window (see closedUnder), watched on every open: Dexie
    // opens it again after the back/forward cache, say.
    conn.on(
      'ready',
      () =>
        conn.backendDB().addEventListener('close', () =>
          // After Dexie's own close handler, whichever runs first: that one opens it again.
          queueMicrotask(() => void closedUnder(conn, reload)),
        ),
      true,
    )
    await db.open()
    const { state, meta, firstRun, replayed, unsaved, unreadable } = await loadInitialState(db, now)
    if (unreadable)
      toast(
        unreadable === 1
          ? '1 note couldn’t be read from this browser’s storage, so it isn’t shown. It’s left there as it is.'
          : `${unreadable} notes couldn’t be read from this browser’s storage, so they aren’t shown. They’re left there as they are.`,
        { tone: 'warn', durationMs: 0 },
      )
    return { state, meta, db, firstRun, replayed, unsaved }
  } catch (e) {
    db?.close()
    console.error('Blankleaf: storage unavailable', e)
    return {
      state: memoryState(now),
      meta: null,
      db: null,
      error: 'Changes here can’t be saved in this browser.',
      replayed: [],
    }
  }
}

/**
 * In-memory start when IndexedDB can't be used: rebuild from journals if there are any.
 * They become this window's one journal, so a note deleted from now on can't come back from
 * an older one, and journals don't pile up with every visit until storage is full.
 */
function memoryState(now: number): InitialState['state'] {
  const found = readAllJournals()
  const journals = found.map((x) => x.journal)
  const notes: Record<string, Note> = {}
  let session: Session | undefined
  let settings: Settings = mergeSettings(undefined)
  let settingsAt = 0
  for (const j of journals) {
    for (const n of j.notes)
      if (!notes[n.id] || notes[n.id].updatedAt < n.updatedAt) notes[n.id] = n
    if (j.session) session = j.session
    // The settings changed last: ones a window only opened with don't win over them.
    const at = j.settingsAt ?? j.at
    if (at >= settingsAt) {
      settings = mergeSettings(j.settings)
      settingsAt = at
    }
  }
  let sess = sanitizeSession(session, notes)
  if (!sess.openTabIds.length) {
    const note = newNoteDraft(now, settings)
    notes[note.id] = note
    sess = { ...sess, openTabIds: [note.id], activeTabId: note.id }
  }
  if (found.length) {
    const kept = Object.values(notes).filter((n) => n.content.trim() || n.title || n.locked)
    // Only once the merged copy is safely written do the old journals go.
    if (writeJournal({ at: now, notes: kept, session: sess, settings, settingsAt }))
      for (const { key } of found) if (key !== journalKey()) clearJournal(key)
  }
  return { notes, session: sess, settings }
}

export async function requestPersistentStorage(
  nav: Navigator = navigator,
): Promise<boolean | 'unsupported'> {
  if (!nav.storage?.persist) return 'unsupported'
  try {
    if (await nav.storage.persisted?.()) return true
    return await nav.storage.persist()
  } catch {
    return false
  }
}

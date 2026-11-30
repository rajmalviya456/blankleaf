import { lastEdited } from '../domain/edited'
import { plainLineBreaks } from '../domain/lineEndings'
import { keptTitle, LOCKED_TITLE } from '../domain/locked'
import { openDb, SCHEMA_VERSION, type Meta, type BlankleafDB } from '../db/db'
import { loadAll, purgeExpiredTrash, putKv, saveNote } from '../db/notesRepo'
import {
  carryOverSpellcheck,
  DEFAULT_SETTINGS,
  emptySession,
  mergeSettings,
  newNoteDraft,
  WELCOME_CONTENT,
} from '../domain/defaults'
import type { Note, Session, Settings } from '../domain/types'
import { clearingDone } from './dataReset'
import { clearJournal, journalKey, readAllJournals, writeJournal } from './journal'
import type { TimedRow, WriteEvent } from './persistence'
import { copyForEdits, type AppState } from './store'

export interface InitialState {
  state: Pick<AppState, 'notes' | 'session' | 'settings'>
  meta: Meta
  tombstoneIds: string[]
  firstRun: boolean
  /** What the journal replay wrote: windows already open take it in (see Sync.announceWrites). */
  replayed: WriteEvent[]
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
 * Replay unsaved work journaled at the last page hide (see journal.ts). An edit made on the copy
 * still stored becomes the note. One made on an older copy, changed in another window since, is
 * saved as a new note beside it: words typed are never dropped. Returns what was written, for
 * the windows already open.
 */
async function replayJournal(db: BlankleafDB, now: number): Promise<WriteEvent[]> {
  const written: WriteEvent[] = []
  for (const { key, journal: j } of readAllJournals()) {
    const wrote: WriteEvent[] = []
    try {
      await db.transaction('rw', [db.notes, db.kv, db.tombstones, db.versions], async () => {
        for (const n of j.notes) {
          if (await db.tombstones.get(n.id)) continue // deleted forever elsewhere
          const current = await db.notes.get(n.id)
          // Stored as it is (or newer) already.
          if (current && current.rev === n.rev && current.updatedAt >= n.updatedAt) continue
          let next = n
          if (current && current.rev > n.rev) {
            // Saved since, by its window before it closed or by another one: words that aren't
            // in it go into a new note beside it.
            if (sameWords(current, n)) continue
            const copy = copyForEdits(n, current)
            if (!copy) continue
            next = { ...newNoteDraft(now, DEFAULT_SETTINGS), ...copy, editedAt: lastEdited(n) }
          }
          const res = await saveNote(db, next, next === n ? (current?.rev ?? 0) : 0)
          if (res.ok) wrote.push({ t: 'note', id: next.id, rev: res.rev })
        }
        // Only over older ones: tabs or settings saved since don't go back to how they were here.
        const session = (await db.kv.get('session')) as TimedRow | undefined
        const settings = (await db.kv.get('settings')) as TimedRow | undefined
        const sessionAt = j.sessionAt ?? j.at
        if (j.session && sessionAt > (session?.at ?? 0)) {
          const row: TimedRow = { key: 'session', value: j.session, at: sessionAt }
          await db.kv.put(row)
        }
        const settingsAt = j.settingsAt ?? j.at
        if (settingsAt > (settings?.at ?? 0)) {
          const row: TimedRow = { key: 'settings', value: j.settings, at: settingsAt }
          await db.kv.put(row)
          wrote.push({ t: 'settings' })
        }
      })
      clearJournal(key) // only once its contents are safely in IndexedDB
      written.push(...wrote)
    } catch (e) {
      console.error('Blankleaf: could not replay unsaved work; keeping it for next time', e)
    }
  }
  return written
}

export async function loadInitialState(db: BlankleafDB, now: number): Promise<InitialState> {
  const replayed = await replayJournal(db, now)
  // Housekeeping must never stand between the user and their notes.
  await purgeExpiredTrash(db, now).catch((e) =>
    console.error('Blankleaf: could not empty old Trash items', e),
  )
  const data = await loadAll(db)
  const settings: Settings = {
    ...mergeSettings(data.settings),
    spellcheck: carryOverSpellcheck(data.settings, data.notes),
  }
  const meta: Meta = { ...DEFAULT_META, ...data.meta }
  // A locked note keeps only a title the person typed. One made from its text and saved
  // before titles were marked (or by an older version) would leave its first line readable.
  const retitled: string[] = []
  const notes: Record<string, Note> = Object.fromEntries(
    data.notes.map((n) => {
      const title = n.locked ? (keptTitle(n) ?? LOCKED_TITLE) : n.title
      if (title !== n.title) retitled.push(n.id)
      return [n.id, { ...n, title, content: plainLineBreaks(n.content) }]
    }),
  )
  // Out of storage too, not just the screen; never in the way of the notes opening.
  await Promise.all(retitled.map((id) => db.notes.update(id, { title: LOCKED_TITLE }))).catch((e) =>
    console.error('Blankleaf: could not retitle locked notes', e),
  )
  let session = sanitizeSession(data.session, notes)
  // Notes saved before the welcome flag existed: this person has been here before.
  if (!meta.welcomeShown && data.notes.length > 0) {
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

  return {
    state: { notes, session, settings },
    meta,
    tombstoneIds: data.tombstoneIds,
    firstRun,
    replayed,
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
    await db.open()
    const { state, meta, firstRun, replayed } = await loadInitialState(db, now)
    return { state, meta, db, firstRun, replayed }
  } catch (e) {
    db?.close()
    console.error('Blankleaf: storage unavailable', e)
    return {
      state: memoryState(now),
      meta: null,
      db: null,
      error: 'Storage unavailable — changes won’t persist',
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

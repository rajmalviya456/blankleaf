import { forceCloseDatabase } from 'fake-indexeddb'
import { onTestFinished } from 'vitest'
import { fillDisk } from '../../tests/fullDisk'
import { openDb, type BlankleafDB } from '../db/db'
import { insertNote, loadAll, putKv, saveNote } from '../db/notesRepo'
import { DEFAULT_SETTINGS, emptySession, newNoteDraft } from '../domain/defaults'
import type { Note } from '../domain/types'
import { LOCKED_TITLE } from '../domain/locked'
import type { Meta } from '../db/db'
import { bootstrap, loadInitialState, requestPersistentStorage } from './bootstrap'
import { registerStorage } from './dataReset'
import { startMemoryJournal } from './memoryJournal'
import { startPersistence } from './persistence'
import { createAppStore, initStore } from './store'
import { toastStore } from '../ui/toast'
import { JOURNAL_PREFIX, readAllJournals, readJournal, writeJournal } from './journal'
import { withTestDb } from '../../tests/db'

const DAY = 86_400_000
const NOW = 100 * DAY
const db = withTestDb('boot')

const note = (patch: Partial<Note> = {}): Note => ({
  ...newNoteDraft(NOW - DAY, DEFAULT_SETTINGS),
  content: 'x',
  rev: 1,
  ...patch,
})

/** A window's own event target, so page hides in one test window don't reach another. */
function fake(): Window {
  const t = new EventTarget() as unknown as Window
  ;(t as unknown as { document: Document }).document = document
  return t
}

describe('loadInitialState', () => {
  it('first run creates Welcome note and marks welcomeShown', async () => {
    const { state } = await loadInitialState(db(), NOW)
    const [welcome] = Object.values(state.notes!)
    expect(welcome.title).toBe('Welcome')
    expect(welcome.content).toMatch(/Welcome to Blankleaf/)
    expect(state.session!.openTabIds).toEqual([welcome.id])
    expect(state.session!.activeTabId).toBe(welcome.id)
    const all = await loadAll(db())
    expect(all.meta?.welcomeShown).toBe(true)
    expect(all.notes.map((n) => n.id)).toEqual([welcome.id])
    expect(welcome.rev).toBe(1)
  })

  it('the first note is the Markdown sample, beside its preview', async () => {
    const { state } = await loadInitialState(db(), NOW)
    const [welcome] = Object.values(state.notes!)
    expect(welcome).toMatchObject({ mode: 'markdown', language: 'markdown' })
    expect(welcome.content).toContain('```mermaid')
    expect(state.session!.perTab[welcome.id]?.previewMode).toBe('split')
  })

  it('someone who already has notes (saved before the welcome flag) never gets Welcome', async () => {
    await insertNote(db(), note({ content: 'my old note' }))
    await putKv(db(), 'meta', { schemaVersion: 1, lastBackupAt: null } as unknown as Meta)
    const { state } = await loadInitialState(db(), NOW)
    expect(Object.values(state.notes!).some((n) => n.title === 'Welcome')).toBe(false)
    expect((await loadAll(db())).meta?.welcomeShown).toBe(true)
  })

  it('reads notes saved with Windows line endings with plain line breaks', async () => {
    const n = note({ content: 'one\r\ntwo' })
    await insertNote(db(), n)
    const { state } = await loadInitialState(db(), NOW)
    expect(state.notes![n.id].content).toBe('one\ntwo')
  })

  it('later runs with no tabs open an empty note instead of Welcome', async () => {
    await putKv(db(), 'meta', { schemaVersion: 1, lastBackupAt: null, welcomeShown: true })
    const { state } = await loadInitialState(db(), NOW)
    const notes = Object.values(state.notes!)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: null, content: '', rev: 0 })
    expect(state.session!.openTabIds).toEqual([notes[0].id])
  })

  it('restores openTabIds, activeTabId and perTab', async () => {
    const a = note()
    const b = note()
    await insertNote(db(), a)
    await insertNote(db(), b)
    const perTab = { [b.id]: { anchor: 1, head: 2, scrollTop: 30, previewMode: 'edit' as const } }
    await putKv(db(), 'session', {
      ...emptySession(),
      openTabIds: [a.id, b.id],
      activeTabId: b.id,
      perTab,
    })
    const { state } = await loadInitialState(db(), NOW)
    expect(state.session).toMatchObject({ openTabIds: [a.id, b.id], activeTabId: b.id, perTab })
  })

  it('drops missing/trashed ids from session', async () => {
    const a = note()
    const closed = note()
    const trashed = note({ deletedAt: NOW - DAY })
    await insertNote(db(), a)
    await insertNote(db(), closed)
    await insertNote(db(), trashed)
    await putKv(db(), 'session', {
      ...emptySession(),
      openTabIds: ['ghost', trashed.id, a.id],
      activeTabId: 'ghost',
      closedStack: ['ghost', trashed.id, closed.id],
      perTab: { ghost: { anchor: 0, head: 0, scrollTop: 0, previewMode: 'edit' } },
    })
    const { state } = await loadInitialState(db(), NOW)
    expect(state.session).toMatchObject({
      openTabIds: [a.id],
      activeTabId: a.id,
      closedStack: [closed.id],
      perTab: {},
    })
  })

  it('adds pinned notes to open tabs, pinned first', async () => {
    const a = note()
    const p = note({ pinned: true })
    await insertNote(db(), a)
    await insertNote(db(), p)
    await putKv(db(), 'session', { ...emptySession(), openTabIds: [a.id], activeTabId: a.id })
    const { state } = await loadInitialState(db(), NOW)
    expect(state.session!.openTabIds).toEqual([p.id, a.id])
    expect(state.session!.activeTabId).toBe(a.id)
  })

  it('a note locked before titles were marked loses a title made from its text', async () => {
    const locked = {
      v: 1 as const,
      salt: 'c2FsdA==',
      iv: 'aXY=',
      data: 'ZGF0YQ==',
      iterations: 600_000,
      origin: 'https://example.test',
    }
    const leaked = note({ content: '', locked, title: 'my bank pin is 4921 (copy)' })
    const typed = note({ content: '', locked, title: 'Bank (copy)', titleFromText: false })
    const chosen = note({ content: '', locked, title: 'Bank details' })
    for (const n of [leaked, typed, chosen]) await insertNote(db(), n)
    const { state } = await loadInitialState(db(), NOW)
    expect(state.notes![leaked.id].title).toBe(LOCKED_TITLE)
    // Not left readable in storage either.
    expect((await db().notes.get(leaked.id))?.title).toBe(LOCKED_TITLE)
    expect(state.notes![typed.id].title).toBe('Bank (copy)')
    expect(state.notes![chosen.id].title).toBe('Bank details')
  })

  it('purges trash older than 30 days', async () => {
    const old = note({ deletedAt: NOW - 31 * DAY })
    await insertNote(db(), old)
    const { state, tombstoneIds } = await loadInitialState(db(), NOW)
    expect(state.notes![old.id]).toBeUndefined()
    expect(tombstoneIds).toContain(old.id)
  })

  it('merges stored settings over defaults', async () => {
    await putKv(db(), 'settings', { tabSize: 4 })
    const { state } = await loadInitialState(db(), NOW)
    expect(state.settings).toEqual({ ...DEFAULT_SETTINGS, tabSize: 4 })
  })
})

describe('bootstrap', () => {
  it('returns usable in-memory state when IndexedDB throws', async () => {
    const result = await bootstrap(NOW, () => {
      throw new Error('IndexedDB is not available')
    })
    expect(result.db).toBeNull()
    // In plain words: the browser's own message is logged, not shown.
    expect(result.error).toBe('Changes here can’t be saved in this browser.')
    expect(Object.values(result.state.notes!)).toHaveLength(1)
    expect(result.state.session!.openTabIds).toHaveLength(1)
  })

  it('opens the database and loads state on success', async () => {
    const result = await bootstrap(NOW, () => db())
    expect(result.db).toBe(db())
    expect(result.error).toBeUndefined()
  })
})

describe('requestPersistentStorage', () => {
  it('reports unsupported when the API is missing', async () => {
    expect(await requestPersistentStorage({} as Navigator)).toBe('unsupported')
  })

  it('returns the browser decision', async () => {
    const nav = { storage: { persist: async () => true, persisted: async () => false } }
    expect(await requestPersistentStorage(nav as unknown as Navigator)).toBe(true)
  })
})

describe('journal replay', () => {
  beforeEach(() => localStorage.clear())

  it('applies newer journaled notes and session, then clears the journal', async () => {
    const stale = note({ content: 'old', updatedAt: NOW - 2 * DAY })
    await insertNote(db(), stale)
    const fresh = { ...newNoteDraft(NOW - 10, DEFAULT_SETTINGS), content: 'brand new' }
    writeJournal({
      at: NOW - 5,
      notes: [{ ...stale, content: 'edited', updatedAt: NOW - 20 }, fresh],
      session: { ...emptySession(), openTabIds: [stale.id, fresh.id], activeTabId: fresh.id },
      settings: { ...DEFAULT_SETTINGS, tabSize: 8 },
    })
    const { state } = await loadInitialState(db(), NOW)
    expect(state.notes![stale.id].content).toBe('edited')
    expect(state.notes![fresh.id].content).toBe('brand new')
    expect(state.session!.openTabIds).toEqual([stale.id, fresh.id])
    expect(state.session!.activeTabId).toBe(fresh.id)
    expect(state.settings!.tabSize).toBe(8)
    const stored = await loadAll(db())
    expect(stored.notes.find((n) => n.id === stale.id)).toMatchObject({ content: 'edited', rev: 2 })
    expect(readJournal()).toBeNull()
  })

  it('does not overwrite a newer stored note with an older journal copy', async () => {
    const current = note({ content: 'newest', updatedAt: NOW - 10 })
    await insertNote(db(), current)
    writeJournal({
      at: NOW - 100,
      notes: [{ ...current, content: 'older', updatedAt: NOW - 100 }],
      session: emptySession(),
      settings: DEFAULT_SETTINGS,
    })
    const { state } = await loadInitialState(db(), NOW)
    expect(state.notes![current.id].content).toBe('newest')
  })

  it.each([
    ['adds a line', { content: 'v1\nline from B' }],
    ['pins it', { pinned: true }],
  ])(
    'keeps words journaled on a copy that another window then %s',
    async (_change, patch: Partial<Note>) => {
      const saved = note({ content: 'v1', updatedAt: NOW - 100 })
      await insertNote(db(), saved)
      // Typed in window A, which closed at once: the words are only in its journal.
      writeJournal(
        {
          at: NOW - 50,
          notes: [{ ...saved, content: 'v1 and words from A', updatedAt: NOW - 60 }],
          settings: DEFAULT_SETTINGS,
          settingsAt: 0,
        },
        `${JOURNAL_PREFIX}A`,
      )
      // Window B, still showing v1, changes the note after that.
      expect(await saveNote(db(), { ...saved, ...patch, updatedAt: NOW - 40 }, saved.rev)).toEqual({
        ok: true,
        rev: 2,
      })
      const { state, replayed } = await loadInitialState(db(), NOW)
      expect(state.notes[saved.id]).toMatchObject({ ...patch, rev: 2 })
      const copy = Object.values(state.notes).find((n) => n.content === 'v1 and words from A')
      expect(copy?.title).toBe('v1 (conflict copy)')
      expect(replayed).toEqual([{ t: 'note', id: copy!.id, rev: 1 }])
      expect(readAllJournals()).toEqual([])
    },
  )

  it('a journaled edit saved before the window closed isn’t copied again', async () => {
    const saved = note({ content: 'v1', updatedAt: NOW - 100 })
    const edited = { ...saved, content: 'v1 and more', updatedAt: NOW - 60 }
    await insertNote(db(), saved)
    writeJournal(
      { at: NOW - 50, notes: [edited], settings: DEFAULT_SETTINGS, settingsAt: 0 },
      `${JOURNAL_PREFIX}A`,
    )
    await saveNote(db(), edited, saved.rev)
    await saveNote(db(), { ...edited, pinned: true, updatedAt: NOW - 40 }, 2)
    const { state, replayed } = await loadInitialState(db(), NOW)
    expect(Object.values(state.notes)).toHaveLength(1)
    expect(state.notes[saved.id]).toMatchObject({ content: 'v1 and more', pinned: true, rev: 3 })
    expect(replayed).toEqual([])
  })

  it('a closed window’s journal doesn’t put back settings or tabs chosen after it', async () => {
    // Window A closes with a note not yet saved; its journal stays (the page is gone).
    const A = createAppStore()
    const target = fake()
    const pa = startPersistence(A, db(), { contentDelay: 60_000, sessionDelay: 60_000, target })
    const a = A.getState().newNote({ content: 'from A' })
    target.dispatchEvent(new Event('pagehide'))
    writeJournal(readJournal()!, `${JOURNAL_PREFIX}A`)
    await pa.flush()
    pa.stop()
    // Then in window B: dark, and a note of its own.
    const B = createAppStore()
    const pb = startPersistence(B, db(), { target: fake() })
    B.getState().updateSettings({ theme: 'dark' })
    const b = B.getState().newNote({ content: 'from B' })
    await pb.flush()
    pb.stop()

    const { state } = await loadInitialState(db(), Date.now())
    expect(state.settings.theme).toBe('dark')
    expect(state.session.openTabIds).toEqual([b])
    expect(state.notes[a].content).toBe('from A')
  })

  it('a window that ran without IndexedDB never puts default settings over saved ones', async () => {
    const B = createAppStore()
    const pb = startPersistence(B, db(), { target: fake() })
    B.getState().updateSettings({ theme: 'dark' })
    await pb.flush()
    pb.stop()
    // Then a window opens without IndexedDB, has words typed in it and closes.
    const memory = await bootstrap(Date.now(), () => {
      throw new Error('IndexedDB is not available')
    })
    const store = createAppStore(memory.state)
    const target = new EventTarget() as unknown as Window
    const stop = startMemoryJournal(store, target)
    store.getState().updateContent(store.getState().session.activeTabId!, 'typed without storage')
    target.dispatchEvent(new Event('pagehide'))
    stop()

    const { state } = await loadInitialState(db(), Date.now())
    expect(state.settings.theme).toBe('dark')
    expect(Object.values(state.notes).map((n) => n.content)).toContain('typed without storage')
  })

  it('replays every window’s journal and skips notes deleted forever', async () => {
    const a = { ...newNoteDraft(NOW - 50, DEFAULT_SETTINGS), content: 'from window A' }
    const b = { ...newNoteDraft(NOW - 40, DEFAULT_SETTINGS), content: 'from window B' }
    const gone = { ...newNoteDraft(NOW - 30, DEFAULT_SETTINGS), content: 'purged elsewhere' }
    await db().tombstones.put({ id: gone.id, purgedAt: NOW - 1 })
    writeJournal({ at: NOW - 20, notes: [a], settings: DEFAULT_SETTINGS }, `${JOURNAL_PREFIX}A`)
    writeJournal(
      { at: NOW - 10, notes: [b, gone], settings: DEFAULT_SETTINGS },
      `${JOURNAL_PREFIX}B`,
    )
    const { state } = await loadInitialState(db(), NOW)
    expect(state.notes![a.id].content).toBe('from window A')
    expect(state.notes![b.id].content).toBe('from window B')
    expect(state.notes![gone.id]).toBeUndefined()
    expect(readAllJournals()).toEqual([])
  })
})

describe('a full disk at start', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  const journaled = () => readAllJournals().flatMap((j) => j.journal.notes.map((n) => n.content))

  /** Boot as the app does: the window's persistence takes what couldn't be stored. */
  async function boot() {
    const result = await bootstrap(NOW, () => db())
    const store = createAppStore(result.state)
    const p = startPersistence(store, db(), {
      contentDelay: 0,
      sessionDelay: 0,
      retryBaseMs: 20,
      target: fake(),
      unsaved: result.unsaved,
    })
    onTestFinished(() => p.stop())
    return { result, s: () => store.getState(), p }
  }

  it('shows the words journaled at the last close, not saved, and stores them once it can', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const saved = note({ content: 'stored text', updatedAt: NOW - 100 })
    await insertNote(db(), saved)
    // Typed, and the window closed before the words were saved: they're only in its journal.
    writeJournal(
      {
        at: NOW - 50,
        notes: [{ ...saved, content: 'journaled words', updatedAt: NOW - 60 }],
        settings: DEFAULT_SETTINGS,
        settingsAt: 0,
      },
      `${JOURNAL_PREFIX}A`,
    )
    const free = fillDisk()
    const { result, s, p } = await boot()
    expect(result.db).toBe(db())
    expect(result.state.notes[saved.id].content).toBe('journaled words')
    await p.flush()
    expect(s().ui.saveStatus).not.toBe('saved')
    // Kept until they're stored, and tried again like any change.
    expect(journaled()).toEqual(['journaled words'])
    free()
    await vi.waitFor(
      async () => expect((await db().notes.get(saved.id))?.content).toBe('journaled words'),
      { timeout: 5000 },
    )
    await vi.waitFor(() => expect(s().ui.saveStatus).toBe('saved'))
    expect(readAllJournals()).toEqual([])
  })

  it('a new note, and words for a note changed elsewhere since, open too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const saved = note({ content: 'v1', updatedAt: NOW - 100 })
    await insertNote(db(), saved)
    const fresh = { ...newNoteDraft(NOW - 70, DEFAULT_SETTINGS), content: 'a new note' }
    writeJournal(
      {
        at: NOW - 50,
        notes: [{ ...saved, content: 'v1 and words from A', updatedAt: NOW - 60 }, fresh],
        session: { ...emptySession(), openTabIds: [saved.id, fresh.id], activeTabId: fresh.id },
        sessionAt: NOW - 55,
        settings: { ...DEFAULT_SETTINGS, tabSize: 8 },
        settingsAt: NOW - 65,
      },
      `${JOURNAL_PREFIX}A`,
    )
    // Changed in another window after that.
    await saveNote(db(), { ...saved, content: 'v1 from B', updatedAt: NOW - 40 }, saved.rev)
    const free = fillDisk()
    const { result, s, p } = await boot()
    const contents = Object.values(result.state.notes).map((n) => n.content)
    expect(contents).toEqual(expect.arrayContaining(['v1 from B', 'v1 and words from A']))
    expect(result.state.notes[fresh.id].content).toBe('a new note')
    expect(result.state.session.activeTabId).toBe(fresh.id)
    expect(result.state.settings.tabSize).toBe(8)
    await p.flush()
    expect(s().ui.saveStatus).toBe('error')
    free()
    await vi.waitFor(() => expect(s().ui.saveStatus).toBe('saved'), { timeout: 5000 })
    const stored = await loadAll(db())
    expect(stored.notes.map((n) => n.content).sort()).toEqual(
      ['a new note', 'v1 and words from A', 'v1 from B'].sort(),
    )
    expect(stored.session?.activeTabId).toBe(fresh.id)
    expect(stored.settings?.tabSize).toBe(8)
    expect(readAllJournals()).toEqual([])
  })
})

describe('site data cleared under an open window', () => {
  let name: string
  beforeEach(() => {
    localStorage.clear()
    toastStore.getState().clear()
    name = `boot-cleared-${Math.random()}`
  })
  afterEach(() => registerStorage(null, null))

  /** A window as the app opens one, with two saved notes. */
  async function openWindow(reload = () => {}) {
    const result = await bootstrap(NOW, () => openDb(name), reload)
    const store = initStore(createAppStore(result.state))
    const p = startPersistence(store, result.db!, {
      contentDelay: 0,
      sessionDelay: 0,
      target: fake(),
    })
    registerStorage(result.db, p)
    const s = () => store.getState()
    const a = s().newNote({ content: 'first note' })
    s().newNote({ content: 'second note' })
    await p.flush()
    await vi.waitFor(() => expect(s().ui.saveStatus).toBe('saved'))
    onTestFinished(() => {
      p.stop()
      result.db!.close()
    })
    return { db: result.db!, s, p, a }
  }

  /** What the browser does when its site data is cleared: the database closes, and is gone. */
  async function clearSiteData(db: BlankleafDB) {
    // Typed as wanting the class, though it takes the connection.
    forceCloseDatabase(db.backendDB() as unknown as Parameters<typeof forceCloseDatabase>[0])
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name)
      req.onsuccess = resolve
      req.onerror = reject
    })
  }

  it('never opens the database again, and says the notes here aren’t saved', async () => {
    const { db, s, p, a } = await openWindow()
    await clearSiteData(db)
    s().updateContent(a, 'first note, typed on')
    await p.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect(s().ui.saveStatus).not.toBe('saved')
    expect(toastStore.getState().toasts.map((t) => t.msg)).toContainEqual(
      expect.stringMatching(/notes in this window are no longer saved/),
    )
    // Not made again with only the note typed in.
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(name)
  })

  it('a dropped connection with the notes still stored (Safari can) carries on saving', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => void vi.restoreAllMocks())
    const { db, s, a } = await openWindow()
    forceCloseDatabase(db.backendDB() as unknown as Parameters<typeof forceCloseDatabase>[0])
    s().updateContent(a, 'first note, typed on')
    await vi.waitFor(
      async () => expect((await db.notes.get(a))?.content).toBe('first note, typed on'),
      { timeout: 5000 },
    )
    await vi.waitFor(() => expect(s().ui.saveStatus).toBe('saved'), { timeout: 5000 })
    expect(
      toastStore
        .getState()
        .toasts.map((t) => t.msg)
        .join(' '),
    ).not.toMatch(/cleared/)
  })

  it('while Clear all data runs in another window, starts over as that does', async () => {
    const reload = vi.fn()
    const { db } = await openWindow(reload)
    localStorage.setItem('blankleaf:clearing', String(Date.now()))
    await clearSiteData(db)
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
    expect(db.hasBeenClosed()).toBe(true)
  })
})

describe('startup resilience', () => {
  beforeEach(() => localStorage.clear())

  it('a failing trash purge does not hide notes', async () => {
    const a = note({ content: 'still here' })
    await insertNote(db(), a)
    await putKv(db(), 'session', { ...emptySession(), openTabIds: [a.id], activeTabId: a.id })
    vi.spyOn(db().notes, 'where').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const result = await bootstrap(NOW, () => db())
    expect(result.db).toBe(db())
    expect(result.state.notes[a.id].content).toBe('still here')
    vi.restoreAllMocks()
  })

  it('a note that can’t be read doesn’t hide the others, and is left in storage as it is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    toastStore.getState().clear()
    const one = note({ content: 'readable one' })
    const damaged = note({ content: 'damaged' })
    const two = note({ content: 'readable two' })
    for (const n of [one, damaged, two]) await insertNote(db(), n)
    // Chrome, when a large value's file is lost: reading them all fails, and so does that one.
    const unreadable = () =>
      new DOMException('Failed to read large IndexedDB value', 'UnknownError')
    vi.spyOn(db().notes, 'toArray').mockRejectedValue(unreadable())
    const get = db().notes.get.bind(db().notes)
    vi.spyOn(db().notes, 'get').mockImplementation(((key: string) =>
      key === damaged.id ? Promise.reject(unreadable()) : get(key)) as typeof get)
    const result = await bootstrap(NOW, () => db())
    expect(result.db).toBe(db())
    expect(result.error).toBeUndefined()
    expect(result.state.notes[one.id].content).toBe('readable one')
    expect(result.state.notes[two.id].content).toBe('readable two')
    expect(result.state.notes[damaged.id]).toBeUndefined()
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
      expect.stringMatching(/^1 note couldn’t be read/),
    ])
    // The others keep saving; that one is never written over or deleted.
    const store = createAppStore(result.state)
    const p = startPersistence(store, db(), { target: fake() })
    store.getState().updateContent(one.id, 'readable one, edited')
    await p.flush()
    p.stop()
    vi.restoreAllMocks()
    expect((await db().notes.get(one.id))?.content).toBe('readable one, edited')
    expect(await db().notes.get(damaged.id)).toMatchObject({ content: 'damaged', rev: 1 })
  })

  it('restores journaled notes when IndexedDB is unavailable', async () => {
    const j = { ...newNoteDraft(NOW - 5, DEFAULT_SETTINGS), content: 'typed in memory mode' }
    writeJournal({
      at: NOW - 1,
      notes: [j],
      session: { ...emptySession(), openTabIds: [j.id], activeTabId: j.id },
      settings: { ...DEFAULT_SETTINGS, tabSize: 4 },
    })
    const result = await bootstrap(NOW, () => {
      throw new Error('IndexedDB is not available')
    })
    expect(result.db).toBeNull()
    expect(result.state.notes[j.id].content).toBe('typed in memory mode')
    expect(result.state.session.openTabIds).toEqual([j.id])
    expect(result.state.settings.tabSize).toBe(4)
  })

  it('without IndexedDB, a note deleted for good stays deleted, and journals don’t pile up', async () => {
    const noIdb = () => {
      throw new Error('IndexedDB is not available')
    }
    const x = { ...newNoteDraft(NOW - 9, DEFAULT_SETTINGS), content: 'delete me' }
    const keep = { ...newNoteDraft(NOW - 8, DEFAULT_SETTINGS), content: 'keep me' }
    writeJournal(
      { at: NOW - 5, notes: [x, keep], settings: DEFAULT_SETTINGS },
      `${JOURNAL_PREFIX}earlier-visit`,
    )
    const first = await bootstrap(NOW, noIdb)
    const store = createAppStore(first.state)
    const target = new EventTarget() as unknown as Window
    const stop = startMemoryJournal(store, target)
    store.getState().trashNote(x.id)
    store.getState().purgeNote(x.id)
    target.dispatchEvent(new Event('pagehide'))
    stop()

    const next = await bootstrap(NOW + 1000, noIdb)
    expect(next.state.notes[x.id]).toBeUndefined()
    expect(next.state.notes[keep.id].content).toBe('keep me')
    expect(readAllJournals()).toHaveLength(1)
  })
})

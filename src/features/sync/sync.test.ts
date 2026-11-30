import type { StoreApi } from 'zustand'
import { openDb, type BlankleafDB } from '../../db/db'
import { loadAll } from '../../db/notesRepo'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { displayTitle } from '../../domain/title'
import { bootstrap } from '../../store/bootstrap'
import { clearAllData, registerStorage } from '../../store/dataReset'
import { startOnBlankLeaf } from '../../store/freshStart'
import { JOURNAL_PREFIX, readAllJournals, writeJournal } from '../../store/journal'
import { startPersistence, type Persistence } from '../../store/persistence'
import { createAppStore, initStore, type AppStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { startSync, type SyncChannel } from './sync'

type AppStoreApi = StoreApi<AppStore>

/** In-memory stand-in for BroadcastChannel shared by "windows" in one test. */
class Hub {
  members = new Set<StubChannel>()
}
class StubChannel implements SyncChannel {
  onmessage: ((e: MessageEvent) => void) | null = null
  private hub: Hub
  constructor(hub: Hub) {
    this.hub = hub
    hub.members.add(this)
  }
  postMessage(data: unknown) {
    for (const m of this.hub.members)
      if (m !== this) queueMicrotask(() => m.onmessage?.({ data } as MessageEvent))
  }
  close() {
    this.hub.members.delete(this)
  }
}

const cleanups: (() => void)[] = []
let name: string

beforeEach(() => {
  name = `sync-${Math.random()}`
  localStorage.clear()
})
afterEach(async () => {
  cleanups.splice(0).forEach((f) => f())
  const db = openDb(name)
  await db.delete()
})

interface WindowOptions {
  db?: BlankleafDB
  store?: AppStoreApi
  /** The page the window is in (the test page, in front and focused, unless given). */
  page?: Window
  contentDelay?: number
  sessionDelay?: number
}

function openWindow(
  hub: Hub,
  reload: () => void = () => {},
  {
    db = openDb(name),
    store = createAppStore(),
    page = window,
    contentDelay = 60_000,
    sessionDelay = 60_000,
  }: WindowOptions = {},
) {
  const ref: { sync?: ReturnType<typeof startSync> } = {}
  const own = fakeWindow()
  const persistence: Persistence = startPersistence(store, db, {
    contentDelay,
    sessionDelay,
    target: own,
    shouldPersistSession: () => ref.sync?.ownsSession() ?? true,
  })
  ref.sync = startSync(store, db, persistence, new StubChannel(hub), page, reload)
  const sync = ref.sync
  cleanups.push(() => {
    sync.stop()
    persistence.stop()
    db.close()
  })
  const hide = () => own.dispatchEvent(new Event('pagehide'))
  return { store, s: () => store.getState(), p: persistence, db, sync, hide }
}

/** A window opened as the app opens one: unsaved work in journals is replayed first. */
async function bootWindow(hub: Hub, reload: () => void = () => {}) {
  const boot = await bootstrap(Date.now(), () => openDb(name), reload)
  if (!boot.db) throw new Error(boot.error)
  const W = openWindow(hub, reload, { db: boot.db, store: createAppStore(boot.state) })
  W.sync.announceWrites(boot.replayed)
  return W
}

/** Each test window gets its own event target so focus events don't leak between them. */
function fakeWindow(): Window {
  const t = new EventTarget() as unknown as Window
  ;(t as unknown as { document: Document }).document = document
  return t
}

/** A page opened in the background (a new tab behind the one in use), and bringing it to front. */
function backgroundPage() {
  const doc = Object.assign(new EventTarget(), {
    visibilityState: 'hidden' as DocumentVisibilityState,
    hasFocus: () => false,
  })
  const page = new EventTarget() as unknown as Window
  ;(page as unknown as { document: typeof doc }).document = doc
  const show = () => {
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  return { page, show }
}

const toasts = () => toastStore.getState().toasts.map((t) => t.msg)

async function shareNote(hub: Hub) {
  const A = openWindow(hub)
  const B = openWindow(hub)
  const id = A.s().newNote()
  A.s().updateContent(id, 'v1')
  await A.p.flush()
  await vi.waitFor(() => expect(B.s().notes[id]?.content).toBe('v1'))
  B.s().openNote(id)
  return { A, B, id }
}

describe('sync between windows', () => {
  it('save in window A updates note in window B', async () => {
    const { A, B, id } = await shareNote(new Hub())
    A.s().updateContent(id, 'v2 from A')
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().notes[id].content).toBe('v2 from A'))
    expect(B.s().notes[id].rev).toBe(A.s().notes[id].rev)
    // B must not echo the change back as its own save.
    await B.p.flush()
    expect((await loadAll(B.db)).notes.find((n) => n.id === id)?.rev).toBe(2)
  })

  it('when a note was last edited is saved and reaches the other window; a pin leaves it', async () => {
    const { A, B, id } = await shareNote(new Hub())
    const edited = A.s().notes[id].editedAt
    expect(edited).toEqual(expect.any(Number))
    expect(B.s().notes[id].editedAt).toBe(edited)
    B.s().togglePin(id)
    await B.p.flush()
    await vi.waitFor(() => expect(A.s().notes[id].pinned).toBe(true))
    expect(A.s().notes[id].editedAt).toBe(edited)
    expect((await loadAll(A.db)).notes.find((n) => n.id === id)?.editedAt).toBe(edited)
  })

  it('concurrent edits produce a conflict copy and lose no text', async () => {
    const { A, B, id } = await shareNote(new Hub())
    A.s().updateContent(id, 'A wins the race')
    B.s().updateContent(id, 'B typed this too')
    await A.p.flush()
    await B.p.flush()
    await vi.waitFor(async () => {
      const notes = (await loadAll(B.db)).notes
      expect(notes.find((n) => n.id === id)?.content).toBe('A wins the race')
      const copy = notes.find((n) => n.id !== id)
      expect(copy?.content).toBe('B typed this too')
      expect(copy?.title).toBe('A wins the race (conflict copy)')
    })
    expect(B.s().notes[id].content).toBe('A wins the race')
    expect(B.s().session.openTabIds).toHaveLength(2)
    expect(B.s().session.openTabIds[0]).toBe(id)
  })

  it('remote update does not overwrite a note with pending local edits', async () => {
    const { A, B, id } = await shareNote(new Hub())
    B.s().updateContent(id, 'B is mid-typing')
    A.s().updateContent(id, 'A saved')
    await A.p.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect(B.s().notes[id].content).toBe('B is mid-typing')
  })

  it('typing in a note another window moves to Trash keeps the typing as a note of its own', async () => {
    toastStore.getState().clear()
    const { A, B, id } = await shareNote(new Hub())
    B.s().updateContent(id, 'B typed this')
    A.s().trashNote(id)
    await A.p.flush()
    await B.p.flush()
    await vi.waitFor(() => expect(Object.keys(B.s().notes)).toHaveLength(2))
    const copy = Object.values(B.s().notes).find((n) => n.id !== id)!
    expect(copy).toMatchObject({ content: 'B typed this', deletedAt: null })
    expect(displayTitle(copy)).toBe('B typed this')
    expect(B.s().notes[id].deletedAt).not.toBeNull()
    expect(B.s().session.activeTabId).toBe(copy.id)
    expect(toasts()).toEqual([
      'Moved to Trash in another window — your edits were saved as a new note.',
    ])
  })

  it('says why an open tab closes when another window moves its note to Trash', async () => {
    const { A, B, id } = await shareNote(new Hub())
    toastStore.getState().clear()
    A.s().trashNote(id)
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().session.openTabIds).not.toContain(id))
    expect(toasts()).toEqual([expect.stringMatching(/“v1”.*Trash in another window/)])
  })

  it('a window already open takes in words replayed from one that closed too soon', async () => {
    const hub = new Hub()
    const { B, id } = await shareNote(hub)
    // Typed in A, which closed at once: the words are only in its journal.
    const typed = { ...B.s().notes[id], content: 'v1 and words from A', updatedAt: Date.now() }
    writeJournal(
      { at: Date.now(), notes: [typed], settings: DEFAULT_SETTINGS },
      `${JOURNAL_PREFIX}A`,
    )
    await bootWindow(hub)
    await vi.waitFor(() => expect(B.s().notes[id].content).toBe('v1 and words from A'))
    // B's next edit is an edit of those words, not a conflict.
    B.s().updateContent(id, 'v1 and words from A, then B')
    await B.p.flush()
    expect((await loadAll(B.db)).notes.map((n) => n.content)).toEqual([
      'v1 and words from A, then B',
    ])
  })

  it('trash and delete in one window reach the other', async () => {
    const { A, B, id } = await shareNote(new Hub())
    A.s().trashNote(id)
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().notes[id].deletedAt).not.toBeNull())
    expect(B.s().session.openTabIds).not.toContain(id)
    A.s().purgeNote(id)
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().notes[id]).toBeUndefined())
  })

  it('Undo of a pinned note moved to Trash gives it back its tab in the other window too', async () => {
    const { A, B, id } = await shareNote(new Hub())
    toastStore.getState().clear()
    // Trash and its Undo work on the app's store: here, window A's.
    initStore(A.store)
    onTestFinished(() => void initStore(createAppStore()))
    A.s().togglePin(id)
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().notes[id].pinned).toBe(true))
    trashWithUndo(id)
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().session.openTabIds).not.toContain(id))
    toastStore
      .getState()
      .toasts.find((t) => t.action?.label === 'Undo')!
      .action!.run()
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().notes[id]).toMatchObject({ pinned: true, deletedAt: null }))
    expect(B.s().session.openTabIds).toEqual([id])
    expect(B.s().session.activeTabId).toBe(id)
  })

  it('a note pinned in one window gets a tab, after the pinned ones, in the others', async () => {
    const { A, B, id } = await shareNote(new Hub())
    const other = B.s().newNote({ content: 'B’s own' })
    B.s().closeTab(id)
    A.s().togglePin(id)
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().notes[id].pinned).toBe(true))
    expect(B.s().session.openTabIds).toEqual([id, other])
    // The tab you're on stays the one you're on.
    expect(B.s().session.activeTabId).toBe(other)
  })

  it('settings changes reach other windows without bouncing back', async () => {
    const { A, B } = await shareNote(new Hub())
    A.s().updateSettings({ editorFontSize: 19 })
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().settings.editorFontSize).toBe(19))
    const before = A.s().settings
    await B.p.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect(A.s().settings).toBe(before)
  })

  it('a setting changed here isn’t undone by an older copy saved in another window', async () => {
    const hub = new Hub()
    const A = openWindow(hub)
    const B = openWindow(hub)
    A.s().updateSettings({ theme: 'dark' })
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().settings.theme).toBe('dark'))
    A.s().updateSettings({ accent: '#8b5cf6' })
    // B saves what it has (dark, default accent) before A has saved the accent.
    await B.p.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect(A.s().settings.accent).toBe('#8b5cf6')
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().settings.accent).toBe('#8b5cf6'))
    await B.p.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect((await A.db.kv.get('settings'))?.value).toMatchObject({
      theme: 'dark',
      accent: '#8b5cf6',
    })
    expect(A.s().settings).toMatchObject({ theme: 'dark', accent: '#8b5cf6' })
  })

  it.each([
    ['A', 'B'],
    ['B', 'A'],
  ])(
    'settings changed in two windows within a second both stay (%s saves first)',
    async (first, second) => {
      const hub = new Hub()
      const w = { A: openWindow(hub), B: openWindow(hub) }
      w.A.s().updateSettings({ theme: 'dark' })
      w.B.s().updateSettings({ editorFontSize: 19 })
      await w[first as 'A' | 'B'].p.flush()
      await w[second as 'A' | 'B'].p.flush()
      const both = { theme: 'dark', editorFontSize: 19 }
      await vi.waitFor(async () => {
        expect((await w.A.db.kv.get('settings'))?.value).toMatchObject(both)
        expect(w.A.s().settings).toMatchObject(both)
        expect(w.B.s().settings).toMatchObject(both)
      })
      // Neither saves the other's change back as its own.
      await w.A.p.flush()
      await w.B.p.flush()
      expect((await w.A.db.kv.get('settings'))?.value).toMatchObject(both)
    },
  )

  it('a window doesn’t save back settings it was sent, over a newer change', async () => {
    const hub = new Hub()
    const A = openWindow(hub)
    const B = openWindow(hub)
    A.s().updateSettings({ theme: 'dark' })
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().settings.theme).toBe('dark'))
    // A saves again straight away (it lost focus, say), before B's save would have run.
    A.s().updateSettings({ accent: '#8b5cf6' })
    await A.p.flush()
    await vi.waitFor(() => expect(B.s().settings.accent).toBe('#8b5cf6'))
    await B.p.flush()
    await new Promise((r) => setTimeout(r, 20))
    expect((await A.db.kv.get('settings'))?.value).toMatchObject({ accent: '#8b5cf6' })
    expect(A.s().settings.accent).toBe('#8b5cf6')
  })

  it('only the most recently opened or focused window saves the tab session', async () => {
    const hub = new Hub()
    const A = openWindow(hub)
    expect(A.sync.ownsSession()).toBe(true)
    const a1 = A.s().newNote()
    A.s().updateContent(a1, 'a')
    await A.p.flush()
    expect((await loadAll(A.db)).session?.openTabIds).toEqual([a1])

    const B = openWindow(hub)
    await vi.waitFor(() => expect(A.sync.ownsSession()).toBe(false))
    expect(B.sync.ownsSession()).toBe(true)
    A.s().newNote()
    await A.p.flush()
    expect((await loadAll(A.db)).session?.openTabIds).toEqual([a1])

    A.sync.claimSession()
    await vi.waitFor(() => expect(B.sync.ownsSession()).toBe(false))
    await A.p.flush()
    expect((await loadAll(A.db)).session?.openTabIds).toHaveLength(2)
  })

  it('a lone window always saves its session, even without focus', async () => {
    const W = openWindow(new Hub())
    const id = W.s().newNote()
    W.s().updateContent(id, 'x')
    await W.p.flush()
    expect((await loadAll(W.db)).session?.openTabIds).toEqual([id])
  })

  it('“Saving…” ends in a window that loses the tab session while it saves', async () => {
    const hub = new Hub()
    const A = openWindow(hub, undefined, { contentDelay: 10, sessionDelay: 150 })
    const B = openWindow(hub)
    A.sync.claimSession()
    await vi.waitFor(() => expect(B.sync.ownsSession()).toBe(false))
    const id = A.s().newNote()
    A.s().updateContent(id, 'typed in A')
    expect(A.s().ui.saveStatus).toBe('saving')
    // A click into B within a second: A's note saves while its session write waits.
    B.sync.claimSession()
    await vi.waitFor(() => expect(A.sync.ownsSession()).toBe(false))
    await vi.waitFor(async () =>
      expect((await loadAll(A.db)).notes.map((n) => n.content)).toEqual(['typed in A']),
    )
    await vi.waitFor(() => expect(A.s().ui.saveStatus).toBe('saved'), { timeout: 2000 })
  })

  it('a window opened in the background leaves the tab session with the one in use', async () => {
    const hub = new Hub()
    const A = openWindow(hub)
    const behind = backgroundPage()
    const C = openWindow(hub, undefined, { page: behind.page })
    await new Promise((r) => setTimeout(r, 20))
    expect(A.sync.ownsSession()).toBe(true)
    expect(C.sync.ownsSession()).toBe(false)
    // Once it's brought to the front, it is the one in use.
    behind.show()
    await vi.waitFor(() => expect(A.sync.ownsSession()).toBe(false))
    expect(C.sync.ownsSession()).toBe(true)
  })

  it('a window opened in the background saves the tab session when it’s the only one', async () => {
    const C = openWindow(new Hub(), undefined, { page: backgroundPage().page })
    await new Promise((r) => setTimeout(r, 20))
    expect(C.sync.ownsSession()).toBe(true)
  })
})

describe('a new window’s blank page', () => {
  it.each(['in a tab behind', 'in the tab in use'])(
    'leaves a note emptied in another window alone, %s there',
    async (where) => {
      const hub = new Hub()
      const A = openWindow(hub)
      const x = A.s().newNote()
      A.s().updateContent(x, 'words')
      await A.p.flush()
      A.s().updateContent(x, '')
      A.s().newNote({ content: 'another note' })
      if (where === 'in the tab in use') A.s().setActive(x)
      await A.p.flush()

      const C = await bootWindow(hub)
      startOnBlankLeaf(C.store)
      await C.p.flush()
      await new Promise((r) => setTimeout(r, 20))
      expect(A.s().notes[x].deletedAt).toBeNull()
      expect(A.s().session.openTabIds).toContain(x)
      expect((await loadAll(A.db)).notes.find((n) => n.id === x)?.deletedAt).toBeNull()
      // C writes on a blank page of its own.
      expect(C.s().session.activeTabId).not.toBe(x)
    },
  )
})

describe('clear all data across windows', () => {
  it('other windows stop saving and reload when one window clears all data', async () => {
    const hub = new Hub()
    const A = openWindow(hub)
    const reload = vi.fn()
    const B = openWindow(hub, reload)
    const id = B.s().newNote()
    B.s().updateContent(id, 'would be written back')
    A.sync.announceCleared()
    await vi.waitFor(() => expect(reload).toHaveBeenCalled())
    await B.p.flush()
    expect((await loadAll(A.db)).notes.find((n) => n.id === id)).toBeUndefined()
  })

  /** Window A with a saved note, set up to clear all data as the Settings button does. */
  async function withOldNote(hub: Hub) {
    const A = openWindow(hub)
    const id = A.s().newNote()
    A.s().updateContent(id, 'old words')
    await A.p.flush()
    registerStorage(A.db, A.p, () => A.sync.announceCleared())
    cleanups.push(() => registerStorage(null, null))
    return { A, id }
  }

  const storedNotes = async () => {
    const db = openDb(name)
    const notes = (await loadAll(db)).notes.map((n) => n.content)
    db.close()
    return notes
  }

  it('a window that reloads at once opens with nothing, and its typing brings nothing back', async () => {
    const hub = new Hub()
    const { id } = await withOldNote(hub)
    let reopened: ReturnType<typeof bootWindow> | undefined
    openWindow(hub, () => (reopened = bootWindow(hub)))
    await clearAllData(() => {})
    expect(reopened).toBeDefined()
    const B = await reopened!
    expect(B.s().notes[id]).toBeUndefined()
    const typed = B.s().newNote()
    B.s().updateContent(typed, 'new words')
    await B.p.flush()
    expect(await storedNotes()).not.toContain('old words')
    expect(await storedNotes()).toContain('new words')
  })

  it('a window that opened just before can’t write the old notes back', async () => {
    const { id } = await withOldNote(new Hub())
    const reload = vi.fn()
    // It loaded the notes, but wasn't told of the clear (it had only just opened).
    const B = await bootWindow(new Hub(), reload)
    expect(B.s().notes[id].content).toBe('old words')
    await clearAllData(() => {})
    expect(reload).toHaveBeenCalled()
    B.s().updateContent(id, 'old words, typed on')
    await B.p.flush()
    B.hide()
    expect(await storedNotes()).toEqual([])
    expect(readAllJournals()).toEqual([])
  })
})

import { openDb, type BlankleafDB } from '../../db/db'
import { loadAll } from '../../db/notesRepo'
import { startPersistence, type Persistence } from '../../store/persistence'
import { createAppStore } from '../../store/store'
import { startSync, type SyncChannel } from './sync'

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
})
afterEach(async () => {
  cleanups.splice(0).forEach((f) => f())
  const db = openDb(name)
  await db.delete()
})

function openWindow(hub: Hub, reload: () => void = () => {}) {
  const db: BlankleafDB = openDb(name)
  const store = createAppStore()
  const ref: { sync?: ReturnType<typeof startSync> } = {}
  const persistence: Persistence = startPersistence(store, db, {
    contentDelay: 60_000,
    sessionDelay: 60_000,
    target: fakeWindow(),
    shouldPersistSession: () => ref.sync?.ownsSession() ?? true,
  })
  ref.sync = startSync(store, db, persistence, new StubChannel(hub), window, reload)
  const sync = ref.sync
  cleanups.push(() => {
    sync.stop()
    persistence.stop()
    db.close()
  })
  return { store, s: () => store.getState(), p: persistence, db, sync }
}

/** Each test window gets its own event target so focus events don't leak between them. */
function fakeWindow(): Window {
  const t = new EventTarget() as unknown as Window
  ;(t as unknown as { document: Document }).document = document
  return t
}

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
})

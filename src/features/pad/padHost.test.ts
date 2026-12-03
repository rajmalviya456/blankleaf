/**
 * The pad host end to end: browsers on one in-memory network, each with its own IndexedDB
 * (fake-indexeddb), and tabs of one browser sharing its database, channels and locks.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { ChannelHub, fakeLocks } from '../../../tests/tabs'
import { openDb, type BlankleafDB } from '../../db/db'
import { loadAll } from '../../db/notesRepo'
import { startPersistence, type Persistence } from '../../store/persistence'
import { createAppStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { __setPbkdf2Iterations, PBKDF2_ITERATIONS } from '../share/crypto'
import type { LockManagerLike } from '../share/host'
import { createMemoryTransport } from '../share/memoryTransport'
import type { ShareTransport, TestTransport } from '../share/transport'
import { startSync } from '../sync/sync'
import { padMeta, padText } from './doc'
import { parsePadHash, type PadLinkParts } from './link'
import { EMPTY_PAD_DOC, getPad, listPads, putPad, TOMBSTONE_MS } from './padsRepo'
import { closePadsOfTrashedNotes } from './closePadsOfTrashedNotes'
import { createPadHost, type PadHost } from './padHost'
import type { Wire } from './protocol'

const APP = 'https://x.dev/blankleaf/'
const DAY = 86_400_000
const SLOW = { timeout: 10_000 }

beforeAll(() => __setPbkdf2Iterations(1000))
afterAll(() => __setPbkdf2Iterations(PBKDF2_ITERATIONS))

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const f of cleanups.splice(0).reverse()) await f()
  toastStore.setState({ toasts: [] })
})

/** The ids this browser has registered with the signaling service right now. */
function counted(t: ShareTransport<Wire>) {
  const hosted = new Set<string>()
  const transport: ShareTransport<Wire> = {
    async host(id, onConn) {
      const h = await t.host(id, onConn)
      hosted.add(id)
      return {
        ...h,
        stop() {
          hosted.delete(id)
          h.stop()
        },
      }
    },
    connect: (id, ms) => t.connect(id, ms),
  }
  return { transport, hosted }
}

interface Browser {
  name: string
  dbName: string
  hub: ChannelHub
  locks: LockManagerLike
  transport: ShareTransport<Wire>
  hosted: Set<string>
  now: () => number
}

let seq = 0
function browser(net: TestTransport<Wire>, now: () => number = Date.now): Browser {
  const dbName = `padhost-${++seq}-${Math.random()}`
  const { transport, hosted } = counted(net)
  cleanups.push(async () => {
    const db = openDb(dbName)
    await db.delete()
  })
  return {
    name: dbName,
    dbName,
    hub: new ChannelHub(),
    locks: fakeLocks(),
    transport,
    hosted,
    now,
  }
}

function fakeWindow(): Window {
  const t = new EventTarget() as unknown as Window
  ;(t as unknown as { document: Document }).document = document
  return t
}

interface Tab {
  db: BlankleafDB
  /** The tab's window, for page events. */
  target: Window
  host: PadHost
  persistence: Persistence
  store: ReturnType<typeof createAppStore>
  s: () => ReturnType<ReturnType<typeof createAppStore>['getState']>
  close(): Promise<void>
}

/** A Blankleaf tab of browser `b`: loads what's stored, saves as it goes, syncs with its other tabs. */
async function openTab(b: Browser, o: { now?: () => number } = {}): Promise<Tab> {
  const db = openDb(b.dbName)
  const data = await loadAll(db)
  const store = createAppStore({ notes: Object.fromEntries(data.notes.map((n) => [n.id, n])) })
  const own = fakeWindow()
  const persistence = startPersistence(store, db, {
    contentDelay: 20,
    sessionDelay: 20,
    target: own,
  })
  const sync = startSync(store, db, persistence, b.hub.open('blankleaf'), window, () => {})
  const host = createPadHost({
    db,
    store,
    persistence,
    transport: b.transport,
    appUrl: APP,
    locks: b.locks,
    now: o.now ?? b.now,
    channel: b.hub.open,
    target: own,
  })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await persistence.flush()
    host.dispose()
    sync.stop()
    persistence.stop()
    db.close()
  }
  cleanups.push(close)
  return { db, target: own, host, persistence, store, s: () => store.getState(), close }
}

const partsOf = (link: string): PadLinkParts => {
  const parts = parsePadHash(new URL(link).hash)
  if (!parts) throw new Error('bad link')
  return parts
}

function noteWith(tab: Tab, content: string, title = 'Interview') {
  return tab.s().newNote({ content, title })
}

const start = (tab: Tab, noteId: string, password: string | null = null) =>
  tab.host.start(noteId, { password, expiresInMs: null, name: 'Owner' })

async function joined(tab: Tab, link: string, password: string | null = null, name = 'Guest') {
  const r = await tab.host.join(partsOf(link), password, name)
  if (!r.ok) throw new Error(`join failed: ${r.reason}`)
  return r.noteId
}

/** What a person types: an edit to the pad's Yjs text, as the editor binding makes it. */
function type(tab: Tab, noteId: string, at: number, text: string) {
  const s = tab.host.sessionFor(noteId)
  if (!s) throw new Error('not a live pad here')
  padText(s.doc).insert(at, text)
}

const content = (tab: Tab, noteId: string) => tab.s().notes[noteId]?.content

describe('pad host', () => {
  it('owner starts a pad; a guest joins and both notes show the same text', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'hello from the owner')

    const created = await start(owner, noteId)
    expect(created.link.startsWith(`${APP}#/p/`)).toBe(true)
    expect(created.message).toContain(created.link)
    expect(owner.s().notes[noteId].pad).toEqual({ id: created.padId, role: 'owner', state: 'live' })

    const guestNote = await joined(guest, created.link)
    expect(guest.s().notes[guestNote]).toMatchObject({
      content: 'hello from the owner',
      title: 'Interview',
      pad: { id: created.padId, role: 'guest', state: 'live' },
    })
    expect(guest.s().session.activeTabId).toBe(guestNote)

    type(owner, noteId, 0, '>> ')
    await vi.waitFor(() => expect(content(guest, guestNote)).toBe('>> hello from the owner'), SLOW)
    type(guest, guestNote, 0, 'G ')
    await vi.waitFor(() => expect(content(owner, noteId)).toBe('G >> hello from the owner'), SLOW)
    await vi.waitFor(() => expect(owner.host.status(noteId)).toEqual({ s: 'live', peers: 1 }), SLOW)
    expect(owner.host.peers(noteId).map((p) => [p.name, p.self, p.owner])).toEqual([
      ['Owner', true, true],
      ['Guest', false, false],
    ])
    expect(owner.host.active().map((r) => r.id)).toEqual([created.padId])
    // The same objects until something changes, for useSyncExternalStore.
    expect(owner.host.active()).toBe(owner.host.active())
    expect(owner.host.status(noteId)).toBe(owner.host.status(noteId))
    expect(owner.host.peers(noteId)).toBe(owner.host.peers(noteId))

    // Both browsers keep their copy, and the pad, on disk.
    await owner.persistence.flush()
    await guest.persistence.flush()
    expect((await guest.db.notes.get(guestNote))?.content).toBe('G >> hello from the owner')
    expect((await getPad(guest.db, created.padId))?.role).toBe('guest')
  })

  it('a guest joining an existing padId reopens its note instead of adding one', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'text')
    const { link } = await start(owner, noteId)
    const first = await joined(guest, link)
    const count = Object.keys(guest.s().notes).length
    guest.s().closeTab(first)
    expect(await joined(guest, link)).toBe(first)
    expect(Object.keys(guest.s().notes)).toHaveLength(count)
    expect(guest.s().session.activeTabId).toBe(first)
    // The owner opening their own link in their browser gets their own note back.
    expect(await joined(owner, link)).toBe(noteId)
  })

  it('two tabs of one browser: one session on the network, both converge, no conflict copies', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const tab1 = await openTab(ownerBrowser)
    const guest = await openTab(browser(net))
    const noteId = noteWith(tab1, 'base')
    const { link } = await start(tab1, noteId)
    await tab1.persistence.flush()
    const tab2 = await openTab(ownerBrowser)
    await tab2.host.resume()
    const guestNote = await joined(guest, link)

    await vi.waitFor(() => expect(tab2.host.sessionFor(noteId)).not.toBeNull(), SLOW)
    expect(tab1.host.sessionFor(noteId)?.session).not.toBeNull()
    expect(tab2.host.sessionFor(noteId)?.session).toBeNull()

    // Typing in both tabs and in the guest's browser at once.
    for (let i = 0; i < 5; i++) {
      type(tab1, noteId, 0, `a${i} `)
      type(tab2, noteId, 0, `b${i} `)
      type(guest, guestNote, 0, `g${i} `)
      await new Promise((r) => setTimeout(r, 5))
    }
    const text = () => padText(tab1.host.sessionFor(noteId)!.doc).toString()
    await vi.waitFor(() => {
      expect(padText(tab2.host.sessionFor(noteId)!.doc).toString()).toBe(text())
      expect(padText(guest.host.sessionFor(guestNote)!.doc).toString()).toBe(text())
      expect(text()).toHaveLength('base'.length + 15 * 3)
      expect(content(tab1, noteId)).toBe(text())
      expect(content(tab2, noteId)).toBe(text())
      expect(content(guest, guestNote)).toBe(text())
    }, SLOW)
    // One participant on the network for both tabs.
    expect(ownerBrowser.hosted.size).toBe(1)
    expect(guest.host.status(guestNote)).toEqual({ s: 'live', peers: 1 })
    expect(tab2.host.status(noteId)).toEqual({ s: 'live', peers: 1 })
    expect(tab2.host.peers(noteId).map((p) => p.name)).toEqual(['Owner', 'Guest'])

    await tab1.persistence.flush()
    await tab2.persistence.flush()
    await new Promise((r) => setTimeout(r, 100))
    await tab1.persistence.flush()
    await tab2.persistence.flush()
    const stored = await tab1.db.notes.toArray()
    expect(stored).toHaveLength(1)
    expect(stored[0].content).toBe(text())
    expect(stored.some((n) => n.title?.includes('conflict copy'))).toBe(false)
    expect(Object.values(tab2.s().notes).some((n) => n.title?.includes('conflict'))).toBe(false)
    expect(
      toastStore
        .getState()
        .toasts.map((t) => t.msg)
        .join(),
    ).not.toMatch(/another window/)

    // Closing the tab on the network hands the pad to the other tab.
    await tab1.close()
    await vi.waitFor(() => expect(tab2.host.sessionFor(noteId)?.session).not.toBeNull(), SLOW)
    type(tab2, noteId, 0, 'after ')
    await vi.waitFor(() => expect(content(guest, guestNote)?.startsWith('after ')).toBe(true), SLOW)
    await vi.waitFor(async () => {
      await tab2.persistence.flush()
      expect((await tab2.db.notes.get(noteId))?.content.startsWith('after ')).toBe(true)
    }, SLOW)
    expect((await tab2.db.notes.toArray()).length).toBe(1)
  })

  it('Stop from a tab that is not on the network is done by the one that is', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const tab1 = await openTab(ownerBrowser)
    const guest = await openTab(browser(net))
    const noteId = noteWith(tab1, 'pad')
    const { link, padId } = await start(tab1, noteId)
    await tab1.persistence.flush()
    const tab2 = await openTab(ownerBrowser)
    await tab2.host.resume()
    const guestNote = await joined(guest, link)
    await vi.waitFor(() => expect(tab2.host.status(noteId)?.s).toBe('live'), SLOW)

    // A waiting tab's own changes to the note (a pin) are saved by the tab on the network.
    tab2.s().togglePin(noteId)
    await vi.waitFor(() => expect(tab1.s().notes[noteId].pinned).toBe(true), SLOW)
    await tab1.persistence.flush()
    expect((await tab1.db.notes.get(noteId))?.pinned).toBe(true)

    await tab2.host.stop(padId)
    await vi.waitFor(() => expect(guest.s().notes[guestNote].pad?.state).toBe('closed'), SLOW)
    expect(tab1.s().notes[noteId].pad?.state).toBe('closed')
    await vi.waitFor(() => expect(tab2.host.sessionFor(noteId)).toBeNull(), SLOW)
    // The waiting tab reports the close too, not the last 'live' it heard.
    expect(tab2.host.status(noteId)).toMatchObject({ s: 'closed' })
    expect(tab1.host.status(noteId)).toMatchObject({ s: 'closed' })
    await tab1.persistence.flush()
    await vi.waitFor(() => expect(tab2.s().notes[noteId].pad?.state).toBe('closed'), SLOW)
    expect(await tab1.db.notes.count()).toBe(1)
  })

  it('a guest copy cannot be started as a pad of its own', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const { link } = await start(owner, noteWith(owner, 'x'))
    const guestNote = await joined(guest, link)
    await expect(start(guest, guestNote)).rejects.toThrow(/Duplicate/)
    await guest.host.leave(guest.s().notes[guestNote].pad!.id)
    await expect(start(guest, guestNote)).rejects.toThrow(/Duplicate/)
  })

  it('a browser shows up once to others: as the tab showing the note, handed over without a gap', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const tab1 = await openTab(ownerBrowser)
    const guest = await openTab(browser(net))
    const noteId = noteWith(tab1, 'pad')
    const { link } = await start(tab1, noteId)
    await tab1.persistence.flush()
    // The note moves to a tab that isn't on the network.
    tab1.s().closeTab(noteId)
    const tab2 = await openTab(ownerBrowser)
    await tab2.host.resume()
    tab2.s().openNote(noteId)
    const guestNote = await joined(guest, link)
    const t2 = () => tab2.host.sessionFor(noteId)!.awareness
    await vi.waitFor(() => expect(t2()).toBeTruthy(), SLOW)
    t2().setLocalStateField('cursor', { anchor: 'a', head: 'b' })

    const owners = () => guest.host.peers(guestNote).filter((p) => p.owner)
    await vi.waitFor(() => {
      expect(owners().map((p) => p.clientId)).toEqual([t2().clientID])
      const state = guest.host.sessionFor(guestNote)!.awareness.getStates().get(t2().clientID)
      expect(state?.cursor).toEqual({ anchor: 'a', head: 'b' })
    }, SLOW)
    // In the owner's browser, that is "you", once.
    expect(tab1.host.peers(noteId).filter((p) => p.self)).toHaveLength(1)
    expect(tab2.host.peers(noteId).filter((p) => p.self)).toHaveLength(1)

    // Switching tabs: the guest never sees the owner leave, and ends with one entry.
    const counts: number[] = []
    const off = guest.host.subscribe(() => counts.push(owners().length))
    tab2.s().closeTab(noteId)
    tab1.s().openNote(noteId)
    const t1 = tab1.host.sessionFor(noteId)!.awareness
    await vi.waitFor(() => expect(owners().map((p) => p.clientId)).toEqual([t1.clientID]), SLOW)
    await new Promise((r) => setTimeout(r, 50))
    off()
    expect(counts).not.toContain(0)
    expect(owners()).toHaveLength(1)
  })

  it('edits saved to the note but not yet to the pad survive a crash and reach the others', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const owner = await openTab(ownerBrowser)
    const noteId = noteWith(owner, 'before')
    const { link, padId } = await start(owner, noteId)
    const stale = await getPad(owner.db, padId)
    await new Promise((r) => setTimeout(r, 5))
    type(owner, noteId, 6, ' and after')
    await owner.persistence.flush()
    expect((await owner.db.notes.get(noteId))?.content).toBe('before and after')
    // A crash: the pad's saved state is still the one before the edit.
    await owner.close()
    const db = openDb(ownerBrowser.dbName)
    await putPad(db, stale!)
    db.close()

    const again = await openTab(ownerBrowser)
    await again.host.resume()
    await vi.waitFor(() => {
      expect(padText(again.host.sessionFor(noteId)!.doc).toString()).toBe('before and after')
    }, SLOW)
    expect(content(again, noteId)).toBe('before and after')
    const guest = await openTab(browser(net))
    const guestNote = await joined(guest, link)
    await vi.waitFor(() => expect(content(guest, guestNote)).toBe('before and after'), SLOW)
  })

  it('edits journaled at page hide but never stored come back once, not twice', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const owner = await openTab(ownerBrowser)
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'before')
    const { link, padId } = await start(owner, noteId)
    const guestNote = await joined(guest, link)
    const stale = await getPad(owner.db, padId)
    await new Promise((r) => setTimeout(r, 5))
    type(owner, noteId, 6, ' and after')
    await vi.waitFor(() => expect(content(guest, guestNote)).toBe('before and after'), SLOW)
    await owner.persistence.flush()

    // Page hide journals what the pad hasn't stored; then the tab dies before its save lands.
    owner.target.dispatchEvent(new Event('pagehide'))
    const key = `blankleaf:pad-unsaved:${padId}`
    const journal = localStorage.getItem(key)
    expect(journal).toBeTruthy()
    await owner.close()
    const db = openDb(ownerBrowser.dbName)
    await putPad(db, stale!)
    db.close()
    localStorage.setItem(key, journal!)

    const again = await openTab(ownerBrowser)
    await again.host.resume()
    await vi.waitFor(() => expect(again.host.status(noteId)).toEqual({ s: 'live', peers: 1 }), SLOW)
    await new Promise((r) => setTimeout(r, 100))
    // The guest already had the edit: it sees it once, and so does the owner.
    expect(content(guest, guestNote)).toBe('before and after')
    expect(content(again, noteId)).toBe('before and after')
    // Stored again, the journal goes.
    await vi.waitFor(() => expect(localStorage.getItem(key)).toBeNull(), SLOW)
  })

  it('page hide journals edits whose save is still under way', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const noteId = noteWith(owner, 'before')
    const { padId } = await start(owner, noteId)
    // The pad's saves hang, as a slow disk's would.
    let release = () => {}
    const real = owner.db.transaction.bind(owner.db) as (...a: unknown[]) => unknown
    vi.spyOn(owner.db, 'transaction').mockImplementation(((...args: unknown[]) =>
      args[1] === owner.db.pads
        ? new Promise<void>((r) => (release = r)).then(() => real(...args))
        : real(...args)) as unknown as typeof owner.db.transaction)
    cleanups.push(() => release())
    type(owner, noteId, 6, ' and after')
    // The save started (a moment after the edit) and hasn't landed when the page hides.
    await new Promise((r) => setTimeout(r, 400))
    owner.target.dispatchEvent(new Event('pagehide'))
    expect(localStorage.getItem(`blankleaf:pad-unsaved:${padId}`)).toBeTruthy()
    release()
    vi.restoreAllMocks()
  })

  it('a pad already joined by another tab, not yet loaded here, is reopened, not dropped', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guestBrowser = browser(net)
    const g1 = await openTab(guestBrowser)
    const g2 = await openTab(guestBrowser)
    const { link, padId } = await start(owner, noteWith(owner, 'x'))
    const noteId = await joined(g1, link)
    await g1.persistence.flush()
    g2.s().removeRemoteNote(noteId) // as if the other tab's save hadn't reached it yet
    expect(await g2.host.join(partsOf(link), null, 'G')).toEqual({ ok: true, noteId })
    expect(await getPad(g2.db, padId)).toBeTruthy()
    expect(g2.s().notes[noteId]).toBeTruthy()
  })

  it('dispose stops a join that is still waiting; start cannot run twice at once', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'x')
    const a = start(owner, noteId)
    await expect(start(owner, noteId)).rejects.toThrow(/already/)
    const { link } = await a
    await owner.close()
    const joining = guest.host.join(partsOf(link), null, 'G')
    await new Promise((r) => setTimeout(r, 20))
    guest.host.dispose()
    await expect(joining).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('a guest reloads and rejoins a password pad without the password', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guestBrowser = browser(net)
    const guest = await openTab(guestBrowser)
    const noteId = noteWith(owner, 'protected')
    const created = await start(owner, noteId, 'correct horse battery')
    expect(created.message).toContain('Password: correct horse battery')
    const guestNote = await joined(guest, created.link, 'correct horse battery')
    const row = await getPad(guest.db, created.padId)
    expect(JSON.stringify(row)).not.toContain('correct horse')
    // Only derived keys are kept, and they can't be read back out; a guest has no owner key.
    expect(row?.roomKey.extractable).toBe(false)
    expect(row?.proofKey.extractable).toBe(false)
    expect(row?.ownerKey).toBeUndefined()
    // Opening the link again here needs no password either.
    expect(await guest.host.join(partsOf(created.link), null, 'Guest')).toEqual({
      ok: true,
      noteId: guestNote,
    })
    await guest.close()

    // Later, a new tab of the guest's browser: no password asked, no join.
    type(owner, noteId, 0, 'while away: ')
    const again = await openTab(guestBrowser)
    await again.host.resume()
    await vi.waitFor(() => expect(content(again, guestNote)).toBe('while away: protected'), SLOW)
    type(again, guestNote, 0, 'back ')
    await vi.waitFor(() => expect(content(owner, noteId)).toBe('back while away: protected'), SLOW)
  })

  it('stop makes guests read-only "closed"; the owner note stays editable', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId)
    const guestNote = await joined(guest, link)
    await vi.waitFor(() => expect(owner.host.status(noteId)?.s).toBe('live'), SLOW)

    await owner.host.stop(padId)
    const ownerPad = owner.s().notes[noteId].pad
    expect(ownerPad).toMatchObject({ id: padId, role: 'owner', state: 'closed' })
    expect(owner.host.sessionFor(noteId)).toBeNull()
    expect(owner.host.active()).toEqual([])
    owner.s().updateContent(noteId, 'mine again')
    expect(content(owner, noteId)).toBe('mine again')

    await vi.waitFor(() => expect(guest.s().notes[guestNote].pad?.state).toBe('closed'), SLOW)
    expect(guest.s().notes[guestNote].pad?.endedAt).toBeGreaterThan(0)
    expect(guest.host.sessionFor(guestNote)).toBeNull()
    expect(guest.host.status(guestNote)).toMatchObject({ s: 'closed' })
    // Both keep the signed close to answer with.
    expect((await getPad(owner.db, padId))?.close).toBeTruthy()
    expect((await getPad(guest.db, padId))?.close).toBeTruthy()
  })

  it('leave makes the guest note a read-only "left" copy and stops syncing', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId)
    const guestNote = await joined(guest, link)
    await vi.waitFor(() => expect(owner.host.status(noteId)?.s).toBe('live'), SLOW)
    await guest.host.leave(padId)
    expect(guest.s().notes[guestNote].pad).toMatchObject({ role: 'guest', state: 'left' })
    expect(guest.host.sessionFor(guestNote)).toBeNull()
    expect(await getPad(guest.db, padId)).toBeUndefined()
    await vi.waitFor(() => expect(owner.host.status(noteId)).toEqual({ s: 'waiting' }), SLOW)
    type(owner, noteId, 0, 'x')
    await new Promise((r) => setTimeout(r, 50))
    expect(content(guest, guestNote)).toBe('pad')
    // Rejoining by the link brings the same note back to life.
    expect(await joined(guest, link)).toBe(guestNote)
    expect(guest.s().notes[guestNote].pad?.state).toBe('live')
    await vi.waitFor(() => expect(content(guest, guestNote)).toBe('xpad'), SLOW)
  })

  it('the owner link opened in another browser joins as a guest and cannot close', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const other = await openTab(browser(net))
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId)
    const otherNote = await joined(other, link)
    expect(other.s().notes[otherNote].pad?.role).toBe('guest')
    await expect(other.host.stop(padId)).rejects.toThrow()
    await vi.waitFor(() => expect(other.host.status(otherNote)?.s).toBe('live'), SLOW)
    expect(other.host.peers(otherNote).find((p) => p.self)?.owner).toBe(false)
    expect(other.host.peers(otherNote).find((p) => !p.self)?.owner).toBe(true)
    expect(owner.s().notes[noteId].pad?.state).toBe('live')
  })

  it('a renamed title, language or mode reaches the other browser', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'pad')
    const { link } = await start(owner, noteId)
    const guestNote = await joined(guest, link)
    owner.s().renameNote(noteId, 'Round 2')
    await vi.waitFor(() => expect(guest.s().notes[guestNote].title).toBe('Round 2'), SLOW)
    guest.s().setLanguage(guestNote, 'python')
    await vi.waitFor(() => expect(owner.s().notes[noteId].language).toBe('python'), SLOW)
    owner.s().setLanguage(noteId, 'markdown')
    owner.s().setNoteMode(noteId, 'plain')
    await vi.waitFor(() => {
      expect(guest.s().notes[guestNote].language).toBe('markdown')
      expect(guest.s().notes[guestNote].mode).toBe('plain')
    }, SLOW)
    expect(padMeta(owner.host.sessionFor(noteId)!.doc).get('title')).toBe('Round 2')
  })

  it('a locked note cannot start a pad', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const id = owner.s().newNote({
      content: '',
      locked: { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: 'x' },
    })
    await expect(start(owner, id)).rejects.toThrow(/locked/i)
    expect(owner.s().notes[id].pad).toBeUndefined()
    expect(await listPads(owner.db)).toEqual([])
  })

  it('dropDoc empties an ended pad’s stored doc and keeps its close; a live pad is untouched', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const liveNote = noteWith(owner, 'live text')
    const endedNote = noteWith(owner, 'ended text')
    const live = await start(owner, liveNote)
    const ended = await start(owner, endedNote)
    await owner.host.stop(ended.padId)
    const before = await getPad(owner.db, live.padId)
    await owner.host.dropDoc(live.padId)
    await owner.host.dropDoc(ended.padId)
    await owner.host.dropDoc('no-such-pad')
    expect(await getPad(owner.db, live.padId)).toEqual(before)
    const row = await getPad(owner.db, ended.padId)
    expect(row?.close).toBeTruthy()
    expect([...(row?.ydoc ?? [])]).toEqual([0, 0])
    expect([...EMPTY_PAD_DOC]).toEqual([...Y.encodeStateAsUpdate(new Y.Doc())])
  })

  it('an owner deleting a pad note for good closes it; guests offline then learn of it after a restart', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const guestBrowser = browser(net)
    const owner = await openTab(ownerBrowser)
    const online = await openTab(browser(net))
    let away = await openTab(guestBrowser)
    const noteId = noteWith(owner, 'secret pad text')
    const { link, padId } = await start(owner, noteId)
    const onlineNote = await joined(online, link)
    const awayNote = await joined(away, link)
    await vi.waitFor(() => expect(owner.host.peers(noteId)).toHaveLength(3), SLOW)
    await away.close()

    cleanups.push(closePadsOfTrashedNotes(owner.store, owner.host, Date.now, null))
    owner.s().trashNote(noteId)
    owner.s().purgeNote(noteId)
    await vi.waitFor(() => expect(online.s().notes[onlineNote].pad?.state).toBe('closed'), SLOW)
    await vi.waitFor(async () => {
      const row = await getPad(owner.db, padId)
      expect(row?.close).toBeTruthy()
      expect([...(row?.ydoc ?? [])]).toEqual([0, 0])
    }, SLOW)
    expect(owner.host.active()).toEqual([])
    await owner.close()
    await online.close()

    // The owner's browser starts again: no note, and the close is still answered with.
    const later = await openTab(ownerBrowser)
    await later.host.resume()
    expect(later.s().notes[noteId]).toBeUndefined()
    // A browser holding a close never dials: the guest coming back online calls it.
    await vi.waitFor(() => expect(ownerBrowser.hosted.size).toBe(1), SLOW)
    away = await openTab(guestBrowser)
    await away.host.resume()
    await vi.waitFor(() => expect(away.s().notes[awayNote].pad?.state).toBe('closed'), SLOW)
    const stored = await getPad(later.db, padId)
    expect([...(stored?.ydoc ?? [])]).toEqual([0, 0])
    expect(new TextDecoder().decode(stored?.ydoc)).not.toContain('secret')
  })

  it('a pad whose note was deleted for good while its stop didn’t get through closes on restart', async () => {
    const net = createMemoryTransport<Wire>()
    const ownerBrowser = browser(net)
    const guestBrowser = browser(net)
    const owner = await openTab(ownerBrowser)
    let guest = await openTab(guestBrowser)
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId)
    const guestNote = await joined(guest, link)
    await vi.waitFor(() => expect(owner.host.status(noteId)?.s).toBe('live'), SLOW)
    // Deleted with no stop at all (the tab closed before it could run, say).
    owner.s().trashNote(noteId)
    owner.s().purgeNote(noteId)
    expect((await getPad(owner.db, padId))?.state).toBe('live')
    await owner.close()
    await guest.close()

    const later = await openTab(ownerBrowser)
    await later.host.resume()
    await vi.waitFor(
      async () => expect((await getPad(later.db, padId))?.state).toBe('closed'),
      SLOW,
    )
    expect(later.host.active()).toEqual([])
    expect([...((await getPad(later.db, padId))?.ydoc ?? [])]).toEqual([0, 0])
    // Holding the close, it only answers: the guest learns of it when it comes back and calls.
    await vi.waitFor(() => expect(ownerBrowser.hosted.size).toBe(1), SLOW)
    guest = await openTab(guestBrowser)
    await guest.host.resume()
    await vi.waitFor(() => expect(guest.s().notes[guestNote].pad?.state).toBe('closed'), SLOW)
  })

  it('a guest whose copy was deleted for good while its leave didn’t get through leaves on restart', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guestBrowser = browser(net)
    const guest = await openTab(guestBrowser)
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId)
    const guestNote = await joined(guest, link)
    await vi.waitFor(() => expect(owner.host.status(noteId)?.s).toBe('live'), SLOW)
    guest.s().trashNote(guestNote)
    guest.s().purgeNote(guestNote)
    await guest.close()

    const later = await openTab(guestBrowser)
    await later.host.resume()
    await vi.waitFor(async () => expect(await getPad(later.db, padId)).toBeUndefined(), SLOW)
    expect(later.host.active()).toEqual([])
    expect(owner.s().notes[noteId].pad?.state).toBe('live')
  })

  it('resume drops tombstones past 30 days and serves the rest', async () => {
    const net = createMemoryTransport<Wire>()
    let clock = Date.now()
    const ownerBrowser = browser(net, () => clock)
    const owner = await openTab(ownerBrowser)
    const oldNote = noteWith(owner, 'old')
    const recentNote = noteWith(owner, 'recent')
    const old = await start(owner, oldNote)
    await owner.host.stop(old.padId)
    clock += 20 * DAY
    const recent = await start(owner, recentNote)
    await owner.host.stop(recent.padId)
    await owner.close()

    clock += 11 * DAY // old: 31 days since its close; recent: 11.
    const later = await openTab(ownerBrowser)
    await later.host.resume()
    expect(await getPad(later.db, old.padId)).toBeUndefined()
    expect((await getPad(later.db, recent.padId))?.state).toBe('closed')

    // The recent one's close still reaches someone opening its link.
    const guest = await openTab(browser(net, () => clock))
    expect(await guest.host.join(partsOf(recent.link), null, 'G')).toMatchObject({
      ok: false,
      reason: 'closed',
    })
    // Past its 30 days it goes too (checked again on resume, and on a timer meanwhile).
    clock += TOMBSTONE_MS
    await later.host.resume()
    expect(await getPad(later.db, recent.padId)).toBeUndefined()
    expect(later.s().notes[recentNote].pad?.state).toBe('closed')
  })

  it('starting again after stop gives a new link; the old one reports closed', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'first')
    const first = await start(owner, noteId)
    await owner.host.stop(first.padId)
    owner.s().updateContent(noteId, 'second round')
    const second = await start(owner, noteId)
    expect(second.link).not.toBe(first.link)
    expect(second.padId).not.toBe(first.padId)
    expect(owner.s().notes[noteId].pad).toEqual({ id: second.padId, role: 'owner', state: 'live' })

    expect(await guest.host.join(partsOf(first.link), null, 'G')).toMatchObject({
      ok: false,
      reason: 'closed',
    })
    const guestNote = await joined(guest, second.link)
    expect(content(guest, guestNote)).toBe('second round')
  })

  it('a pad that expires marks the guest’s copy as expired, not closed by its owner', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'brief')
    const { link } = await owner.host.start(noteId, {
      password: null,
      // Long enough to join first on a busy machine.
      expiresInMs: 6000,
      name: 'Owner',
    })
    const guestNote = await joined(guest, link)
    await vi.waitFor(
      () =>
        expect(guest.s().notes[guestNote].pad).toMatchObject({ state: 'closed', expired: true }),
      SLOW,
    )
    expect(guest.host.status(guestNote)).toEqual({ s: 'expired' })
  })

  it('a wrong password is reported with no cool-down, and the right one then gets in', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'secret')
    const { link } = await start(owner, noteId, 'correct horse battery')
    const r = await guest.host.join(partsOf(link), 'wrong horse battery', 'G')
    expect(r).toEqual({ ok: false, reason: 'wrong-password' })
    expect(Object.values(guest.s().notes)).toEqual([])
    const noteHere = await joined(guest, link, 'correct horse battery')
    expect(content(guest, noteHere)).toBe('secret')
  })

  it('four wrong passwords have no cool-down; the fifth starts one', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'secret')
    const { link } = await start(owner, noteId, 'correct horse battery')
    for (let i = 0; i < 4; i++) {
      const r = await guest.host.join(partsOf(link), `wrong guess ${i}`, 'G')
      expect(r).toEqual({ ok: false, reason: 'wrong-password' })
    }
    const fifth = await guest.host.join(partsOf(link), 'wrong guess 4', 'G')
    expect(fifth).toMatchObject({ ok: false, reason: 'wrong-password' })
    expect(fifth.ok === false && fifth.retryAt).toBeGreaterThan(Date.now())
    const again = await guest.host.join(partsOf(link), 'correct horse battery', 'G')
    expect(again).toMatchObject({ ok: false, reason: 'cooldown' })
    expect(again.ok === false && again.retryAt).toBeGreaterThan(Date.now())
    expect(Object.values(guest.s().notes)).toEqual([])
  })

  it('a pad joined meanwhile in another tab reopens during this tab’s cool-down', async () => {
    const net = createMemoryTransport<Wire>()
    // The owner's clock, moved past the 30 s it backs the guessing browser off for.
    let later = 0
    const owner = await openTab(browser(net, () => Date.now() + later))
    const b = browser(net)
    const guest = await openTab(b)
    const noteId = noteWith(owner, 'secret')
    const { link } = await start(owner, noteId, 'correct horse battery')
    for (let i = 0; i < 5; i++) await guest.host.join(partsOf(link), `wrong guess ${i}`, 'G')
    // The owner hears out the last guess a moment after the guest gives up on it.
    await new Promise((r) => setTimeout(r, 500))
    later = 31_000
    expect(await guest.host.join(partsOf(link), 'correct horse battery', 'G')).toMatchObject({
      reason: 'cooldown',
    })
    // Another tab of the same browser gets in; then this one needs no password, so no cool-down.
    const other = await openTab(b)
    const guestNote = await joined(other, link, 'correct horse battery')
    await other.persistence.flush()
    expect(await guest.host.join(partsOf(link), null, 'G')).toEqual({
      ok: true,
      noteId: guestNote,
    })
  })

  it('keeps waiting while nobody is online, telling how it goes, until aborted', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'x')
    const { link } = await start(owner, noteId)
    await owner.close()
    const seen: string[] = []
    const ac = new AbortController()
    const joining = guest.host.join(partsOf(link), null, 'G', ac.signal, (st) => seen.push(st.s))
    await vi.waitFor(() => expect(seen).toContain('waiting'), SLOW)
    ac.abort()
    await expect(joining).rejects.toMatchObject({ name: 'AbortError' })
    expect(Object.values(guest.s().notes)).toEqual([])
  })

  it('an expired link reports expired without going online', async () => {
    const net = createMemoryTransport<Wire>()
    const guestBrowser = browser(net)
    const guest = await openTab(guestBrowser)
    const parts: PadLinkParts = {
      key: new Uint8Array(32).fill(1),
      exp: Math.floor(Date.now() / 1000) - 10,
      hasPassword: false,
      ownerPub: new Uint8Array(32).fill(2),
    }
    expect(await guest.host.join(parts, null, 'G')).toEqual({ ok: false, reason: 'expired' })
    expect(guestBrowser.hosted.size).toBe(0)
  })

  it('remembers the display name and shows it to others', async () => {
    const net = createMemoryTransport<Wire>()
    const b = browser(net)
    const tab = await openTab(b)
    expect(tab.host.getName()).toBe('Guest')
    tab.host.setName('Ada')
    expect(tab.host.getName()).toBe('Ada')
    await vi.waitFor(async () => expect((await tab.db.kv.get('padName'))?.value).toBe('Ada'))
    const next = await openTab(b)
    await next.host.resume()
    expect(next.host.getName()).toBe('Ada')
  })

  it('the link and message can be shown again from the pad row', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const noteId = noteWith(owner, 'x')
    const created = await start(owner, noteId, 'correct horse battery')
    const row = owner.host.active()[0]
    expect(owner.host.linkFor(row)).toBe(created.link)
    // The password is never stored, so the message shown again can't include it.
    expect(owner.host.messageFor(row)).toContain(created.link)
    expect(owner.host.messageFor(row)).not.toContain('correct horse')
    expect(owner.host.messageFor(row)).toMatch(/needs a password.*separately/)
  })
  it('tells what it already has of a link, with no password: live, left, closed or nothing', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId, 'correct horse battery')
    expect(await guest.host.has(partsOf(link))).toBeNull()
    expect(await owner.host.has(partsOf(link))).toBe('live')
    const guestNote = await joined(guest, link, 'correct horse battery')
    expect(await guest.host.has(partsOf(link))).toBe('live')
    await guest.host.leave(padId)
    expect(await guest.host.has(partsOf(link))).toBe('left')
    // Left: joining again needs the password (the keys went), and brings the same note back.
    expect(await guest.host.join(partsOf(link), null, 'G')).toMatchObject({
      ok: false,
      reason: 'wrong-password',
    })
    await owner.host.stop(padId)
    expect(await owner.host.has(partsOf(link))).toBe('closed')
    expect(guest.s().notes[guestNote].pad?.state).toBe('left')
  })

  it('a stored "left" row rejoins as an ordinary join into the same note, not "closed"', async () => {
    const net = createMemoryTransport<Wire>()
    const owner = await openTab(browser(net))
    const guest = await openTab(browser(net))
    const noteId = noteWith(owner, 'pad')
    const { link, padId } = await start(owner, noteId, 'correct horse battery')
    const guestNote = await joined(guest, link, 'correct horse battery')
    const row = (await getPad(guest.db, padId))!
    await guest.host.leave(padId)
    // As a browser that stored the leave rather than dropping the row.
    await putPad(guest.db, { ...row, state: 'left' })
    expect(await guest.host.has(partsOf(link))).toBe('left')
    expect(await joined(guest, link, 'correct horse battery')).toBe(guestNote)
    expect(guest.s().notes[guestNote].pad).toMatchObject({ role: 'guest', state: 'live' })
    expect(Object.keys(guest.s().notes)).toHaveLength(1)
    expect(await guest.host.has(partsOf(link))).toBe('live')
  })
})

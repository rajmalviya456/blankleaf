import { act, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeLocks } from '../../../tests/tabs'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { TRASH_UNDO_MS, toastStore } from '../../ui/toast'
import { Toaster } from '../../ui/Toaster'
import type { LockManagerLike } from '../share/host'
import { trashUndoKey, trashWithUndo } from '../sidebar/trashWithUndo'
import { closePadsOfTrashedNotes, UNDO_SYNC_GRACE_MS } from './closePadsOfTrashedNotes'

const OWNER: NotePad = { id: 'pad-1', role: 'owner', state: 'live' }
const GUEST: NotePad = { id: 'pad-2', role: 'guest', state: 'live' }

function fakeHost() {
  return {
    stop: vi.fn(async (_id: string) => {}),
    leave: vi.fn(async (_id: string) => {}),
    dropDoc: vi.fn(async (_id: string) => {}),
  }
}

const offs: (() => void)[] = []

function setup(pad?: NotePad, locks: LockManagerLike | null = null) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: 'pad text', pad })
  const host = fakeHost()
  offs.push(closePadsOfTrashedNotes(store, host, Date.now, locks))
  return { store, s, id, host }
}

/** The Undo window ending as the toast list shows it: its toast going away. */
const undoGone = (id: string) =>
  toastStore.setState({
    toasts: toastStore.getState().toasts.filter((t) => t.key !== trashUndoKey(id)),
  })
const undo = () => toastStore.getState().toasts.at(-1)!.action!.run()

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  offs.splice(0).forEach((off) => off())
  toastStore.getState().clear()
  vi.useRealTimers()
})

describe('closePadsOfTrashedNotes', () => {
  it('the Trash Undo window is 8 s', () => {
    expect(TRASH_UNDO_MS).toBe(8000)
  })

  it('an owner trashing a pad note closes it 8 s later if still in Trash', async () => {
    const { id, host } = setup(OWNER)
    trashWithUndo(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS - 1)
    expect(host.stop).not.toHaveBeenCalled()
    undoGone(id)
    await vi.advanceTimersByTimeAsync(1)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.leave).not.toHaveBeenCalled()
  })

  it('Undo within 8 s keeps the pad live', async () => {
    const { s, id, host } = setup(OWNER)
    trashWithUndo(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS - 100)
    undo()
    undoGone(id)
    expect(s().notes[id].deletedAt).toBeNull()
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS * 2)
    expect(host.stop).not.toHaveBeenCalled()
  })

  it('a held Undo toast (hovered or focused) keeps the window open until it goes', async () => {
    const { s, id, host } = setup(OWNER)
    trashWithUndo(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS + 5000)
    expect(host.stop).not.toHaveBeenCalled()
    undo()
    undoGone(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    expect(s().notes[id].deletedAt).toBeNull()
    expect(host.stop).not.toHaveBeenCalled()

    // Trashed again and its toast taken away by then: closed as the window ends.
    trashWithUndo(id)
    undoGone(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
  })

  it('restored from Trash another way within 8 s, the pad stays live', async () => {
    const { s, id, host } = setup(OWNER)
    s().trashNote(id)
    await vi.advanceTimersByTimeAsync(3000)
    s().restoreNote(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    expect(host.stop).not.toHaveBeenCalled()
  })

  it('deleting for good closes at once, then drops the pad’s stored text', async () => {
    const { s, id, host } = setup(OWNER)
    s().trashNote(id)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.dropDoc).toHaveBeenCalledWith('pad-1')
    expect(host.stop.mock.invocationCallOrder[0]).toBeLessThan(
      host.dropDoc.mock.invocationCallOrder[0],
    )
    // Not again when the Undo window would have ended.
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    expect(host.stop).toHaveBeenCalledTimes(1)
  })

  it('Empty Trash closes every live pad in it at once', async () => {
    const { s, id, host } = setup(OWNER)
    const guestNote = s().newNote({ content: 'theirs', pad: GUEST })
    s().trashNote(id)
    s().trashNote(guestNote)
    s().emptyTrash()
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.leave).toHaveBeenCalledWith('pad-2')
  })

  it('a guest trashing their copy leaves the pad after 8 s', async () => {
    const { id, host } = setup(GUEST)
    trashWithUndo(id)
    undoGone(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS - 1)
    expect(host.leave).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(host.leave).toHaveBeenCalledWith('pad-2')
    expect(host.stop).not.toHaveBeenCalled()
  })

  it('a guest deleting their copy for good leaves at once', async () => {
    const { s, id, host } = setup(GUEST)
    s().trashNote(id)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.leave).toHaveBeenCalledWith('pad-2')
  })

  it('an ended pad has nothing to close; deleted for good, its close stays but its text goes', async () => {
    const closed: NotePad = { ...OWNER, state: 'closed', endedAt: 1 }
    const { s, id, host } = setup(closed)
    const left = s().newNote({ content: 'left', pad: { ...GUEST, state: 'left', endedAt: 1 } })
    s().trashNote(id)
    s().trashNote(left)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    s().emptyTrash()
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).not.toHaveBeenCalled()
    expect(host.leave).not.toHaveBeenCalled()
    expect(host.dropDoc).toHaveBeenCalledTimes(1)
    expect(host.dropDoc).toHaveBeenCalledWith('pad-1')
  })

  it('started late, a pad note seen before and gone since was deleted meanwhile', async () => {
    const store = initStore(createAppStore())
    const host = fakeHost()
    const seen = { gone: noteStub('gone', OWNER), left: noteStub('left', GUEST) }
    store.getState().newNote({ content: 'still here' })
    offs.push(closePadsOfTrashedNotes(store, host, Date.now, null, seen))
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.dropDoc).toHaveBeenCalledWith('pad-1')
    expect(host.leave).toHaveBeenCalledWith('pad-2')
  })

  it('asks nothing of the pad host for notes that were never pads', async () => {
    const { s, id, host } = setup()
    s().updateContent(id, 'edited')
    s().trashNote(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).not.toHaveBeenCalled()
    expect(host.leave).not.toHaveBeenCalled()
    expect(host.dropDoc).not.toHaveBeenCalled()
  })

  it('at start, a pad note left in Trash closes once its window has ended', async () => {
    const now = Date.now()
    const store = initStore(
      createAppStore({
        notes: {
          late: { ...noteStub('late', OWNER), deletedAt: now - TRASH_UNDO_MS - 1 },
          soon: { ...noteStub('soon', GUEST), deletedAt: now - 3000 },
        },
      }),
    )
    const host = fakeHost()
    offs.push(closePadsOfTrashedNotes(store, host, Date.now, null))
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.leave).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS - 3000)
    expect(host.leave).toHaveBeenCalledWith('pad-2')
  })

  it('a delete during a leave under way doesn’t leave again', async () => {
    const { s, id, host } = setup(GUEST)
    let done = () => {}
    host.leave.mockImplementationOnce(() => new Promise<void>((r) => (done = r)))
    s().trashNote(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    expect(host.leave).toHaveBeenCalledTimes(1)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    done()
    await vi.advanceTimersByTimeAsync(0)
    expect(host.leave).toHaveBeenCalledTimes(1)
  })

  it('the toast going away on its own, as the Toaster does it, ends the window', async () => {
    const { id, host } = setup(OWNER)
    const view = render(createElement(Toaster))
    act(() => trashWithUndo(id))
    await act(() => vi.advanceTimersByTimeAsync(TRASH_UNDO_MS - 1))
    expect(host.stop).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(toastStore.getState().toasts).toEqual([])
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    view.unmount()
  })

  it('a failure to close is logged, not thrown', async () => {
    const { s, id, host } = setup(OWNER)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    host.stop.mockRejectedValueOnce(new Error('offline'))
    s().trashNote(id)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('does nothing once stopped', async () => {
    const { s, id, host } = setup(OWNER)
    s().trashNote(id)
    offs.splice(0).forEach((off) => off())
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).not.toHaveBeenCalled()
  })
})

describe('with several windows (Web Locks)', () => {
  /** Another window's Undo toast showing: it holds the lock until `release`. */
  function otherWindowHolds(locks: LockManagerLike, id: string) {
    let release = () => {}
    void locks.request(
      trashUndoKey(id),
      { mode: 'exclusive' },
      () => new Promise<void>((r) => (release = r)),
    )
    return () => release()
  }

  it('the window that trashed the note holds its lock while the Undo toast shows', async () => {
    const locks = fakeLocks()
    const { id } = setup(OWNER, locks)
    trashWithUndo(id)
    await vi.advanceTimersByTimeAsync(0)
    let free = false
    void locks.request(trashUndoKey(id), { mode: 'exclusive' }, async () => {
      free = true
    })
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS * 2)
    expect(free).toBe(false)
    undoGone(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(free).toBe(true)
  })

  it('an Undo in the trashing window after this one’s 8 s keeps the pad live', async () => {
    const locks = fakeLocks()
    const { s, id, host } = setup(OWNER, locks)
    const release = otherWindowHolds(locks, id)
    await vi.advanceTimersByTimeAsync(0)
    s().trashNote(id) // As sync brings it: no toast in this window.
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS + 5000)
    expect(host.stop).not.toHaveBeenCalled()
    release()
    await vi.advanceTimersByTimeAsync(UNDO_SYNC_GRACE_MS / 2)
    s().restoreNote(id) // The Undo arrives by sync.
    await vi.advanceTimersByTimeAsync(UNDO_SYNC_GRACE_MS * 2)
    expect(host.stop).not.toHaveBeenCalled()
  })

  it('no Undo there: closed once the trashing window lets go, after a moment for sync', async () => {
    const locks = fakeLocks()
    const { s, id, host } = setup(GUEST, locks)
    const release = otherWindowHolds(locks, id)
    await vi.advanceTimersByTimeAsync(0)
    s().trashNote(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS + 5000)
    release()
    await vi.advanceTimersByTimeAsync(UNDO_SYNC_GRACE_MS - 1)
    expect(host.leave).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10)
    expect(host.leave).toHaveBeenCalledWith('pad-2')
  })

  it('nobody holding the lock (the trashing window closed): closed at 8 s and the moment for sync', async () => {
    const { s, id, host } = setup(OWNER, fakeLocks())
    s().trashNote(id)
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS + UNDO_SYNC_GRACE_MS + 10)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
  })

  it('started late (its code loads once a note has a pad): an Undo toast already up holds the window', async () => {
    const locks = fakeLocks()
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'pad text', pad: OWNER })
    trashWithUndo(id)
    offs.push(closePadsOfTrashedNotes(store, fakeHost(), Date.now, locks))
    await vi.advanceTimersByTimeAsync(0)
    let free = false
    void locks.request(trashUndoKey(id), { mode: 'exclusive' }, async () => {
      free = true
    })
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS * 2)
    expect(free).toBe(false)
    undoGone(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(free).toBe(true)
  })
})

function noteStub(id: string, pad: NotePad) {
  const store = createAppStore()
  const made = store.getState().newNote({ id, content: id, pad })
  return store.getState().notes[made]
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { TRASH_UNDO_MS, toastStore } from '../../ui/toast'
import { trashUndoKey, trashWithUndo } from '../sidebar/trashWithUndo'
import { closePadsOfTrashedNotes } from './closePadsOfTrashedNotes'

const OWNER: NotePad = { id: 'pad-1', role: 'owner', state: 'live' }
const GUEST: NotePad = { id: 'pad-2', role: 'guest', state: 'live' }

function fakeHost() {
  return {
    stop: vi.fn(async (_id: string) => {}),
    leave: vi.fn(async (_id: string) => {}),
    forget: vi.fn(async (_id: string) => {}),
  }
}

const offs: (() => void)[] = []

function setup(pad?: NotePad) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: 'pad text', pad })
  const host = fakeHost()
  offs.push(closePadsOfTrashedNotes(store, host))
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

  it('deleting for good closes at once, and drops what is stored of the pad', async () => {
    const { s, id, host } = setup(OWNER)
    s().trashNote(id)
    s().purgeNote(id)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.forget).toHaveBeenCalledWith('pad-1')
    expect(host.stop.mock.invocationCallOrder[0]).toBeLessThan(
      host.forget.mock.invocationCallOrder[0],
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

  it('an ended pad has nothing to close; deleted for good, its stored close goes', async () => {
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
    expect(host.forget).toHaveBeenCalledTimes(1)
    expect(host.forget).toHaveBeenCalledWith('pad-1')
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
    expect(host.forget).not.toHaveBeenCalled()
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
    offs.push(closePadsOfTrashedNotes(store, host))
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.leave).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(TRASH_UNDO_MS - 3000)
    expect(host.leave).toHaveBeenCalledWith('pad-2')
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

function noteStub(id: string, pad: NotePad) {
  const store = createAppStore()
  const made = store.getState().newNote({ id, content: id, pad })
  return store.getState().notes[made]
}

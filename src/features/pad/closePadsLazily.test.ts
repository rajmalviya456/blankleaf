import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { CLOSE_PADS_RETRY_MAX_MS, CLOSE_PADS_RETRY_MS, closePadsLazily } from './closePadsLazily'
import * as real from './closePadsOfTrashedNotes'

const OWNER: NotePad = { id: 'pad-1', role: 'owner', state: 'live' }

function fakeHost() {
  return {
    stop: vi.fn(async (_id: string) => {}),
    leave: vi.fn(async (_id: string) => {}),
    dropDoc: vi.fn(async (_id: string) => {}),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  toastStore.getState().clear()
  vi.useRealTimers()
})

describe('closePadsLazily', () => {
  it('loads nothing while no note has a pad, then once a note gets one', async () => {
    const store = initStore(createAppStore())
    const load = vi.fn(async () => real)
    closePadsLazily(store, fakeHost(), load)
    const id = store.getState().newNote({ content: 'plain' })
    store.getState().updateContent(id, 'still plain')
    await vi.advanceTimersByTimeAsync(0)
    expect(load).not.toHaveBeenCalled()
    store.getState().newNote({ content: 'pad text', pad: OWNER })
    store.getState().updateContent(id, 'typing on')
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('loads at once when a note already has a pad', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'pad text', pad: OWNER })
    const load = vi.fn(async () => real)
    closePadsLazily(store, fakeHost(), load)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a pad note deleted for good while the code downloads still closes its pad', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const host = fakeHost()
    let release = () => {}
    const downloaded = new Promise<void>((r) => (release = r))
    closePadsLazily(store, host, () => downloaded.then(() => real))
    const id = s().newNote({ content: 'pad text', pad: OWNER })
    s().trashNote(id)
    s().purgeNote(id)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(host.stop).toHaveBeenCalledWith('pad-1')
    expect(host.dropDoc).toHaveBeenCalledWith('pad-1')
  })

  it('tries again less often while downloads keep failing, up to every 5 minutes', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'pad text', pad: OWNER })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi.fn<() => Promise<typeof real>>().mockRejectedValue(new Error('offline'))
    closePadsLazily(store, fakeHost(), load)
    await vi.advanceTimersByTimeAsync(0)
    const waits: number[] = []
    for (let i = 0; i < 9; i++) {
      const before = load.mock.calls.length
      let waited = 0
      while (load.mock.calls.length === before) {
        await vi.advanceTimersByTimeAsync(1000)
        waited += 1000
      }
      waits.push(waited)
    }
    expect(waits).toEqual([5, 10, 20, 40, 80, 160, 300, 300, 300].map((s) => s * 1000))
    expect(CLOSE_PADS_RETRY_MAX_MS).toBe(300_000)
    error.mockRestore()
  })

  it('a failed download is tried again a little later', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'pad text', pad: OWNER })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi
      .fn<() => Promise<typeof real>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(real)
    closePadsLazily(store, fakeHost(), load)
    await vi.advanceTimersByTimeAsync(CLOSE_PADS_RETRY_MS - 1)
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(load).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})

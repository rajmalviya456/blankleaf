import { describe, expect, it, vi } from 'vitest'
import type { ShareRow } from '../../db/db'
import type { ShareHost } from './host'
import { lazyShareHost } from './lazyShareHost'

const ROW = { id: 's1', noteId: 'n1' } as ShareRow

function fakeHost() {
  const subs = new Set<() => void>()
  let rows: ShareRow[] = []
  const host = {
    resume: vi.fn(async () => {
      rows = [ROW]
      subs.forEach((cb) => cb())
    }),
    stop: vi.fn(async (_id: string) => {}),
    refresh: vi.fn(async () => {}),
    active: () => rows,
    reconnecting: () => ['s1'],
    messageFor: (r: ShareRow) => `message for ${r.id}`,
    subscribe: (cb: () => void) => {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
    dispose: vi.fn(),
  }
  return host
}

describe('lazyShareHost', () => {
  it('has no shares until its code loads, then is the host', async () => {
    const real = fakeHost()
    const host = lazyShareHost(async () => real as unknown as ShareHost)
    const changed = vi.fn()
    host.subscribe(changed)
    expect(host.active()).toEqual([])
    expect(host.reconnecting()).toEqual([])
    expect(() => host.messageFor(ROW)).toThrow()
    await host.resume()
    expect(real.resume).toHaveBeenCalledTimes(1)
    expect(host.active()).toEqual([ROW])
    expect(host.reconnecting()).toEqual(['s1'])
    expect(host.messageFor(ROW)).toBe('message for s1')
    // Once on load, once for the shares read.
    expect(changed).toHaveBeenCalledTimes(2)
    await host.stop('s1')
    expect(real.stop).toHaveBeenCalledWith('s1')
  })

  it('loads its code once', async () => {
    const load = vi.fn(async () => fakeHost() as unknown as ShareHost)
    const host = lazyShareHost(load)
    await Promise.all([host.resume(), host.stop('a'), host.refresh()])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a failed download is tried again on the next call', async () => {
    const real = fakeHost()
    const load = vi
      .fn<() => Promise<ShareHost>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(real as unknown as ShareHost)
    const host = lazyShareHost(load)
    await expect(host.resume()).rejects.toThrow('offline')
    await host.resume()
    expect(load).toHaveBeenCalledTimes(2)
    expect(host.active()).toEqual([ROW])
  })

  it('disposed before its code loads, the host is disposed as it arrives', async () => {
    const real = fakeHost()
    let release = () => {}
    const downloaded = new Promise<void>((r) => (release = r))
    const host = lazyShareHost(() => downloaded.then(() => real as unknown as ShareHost))
    const resumed = host.resume()
    host.dispose()
    release()
    await resumed
    expect(real.dispose).toHaveBeenCalled()
    expect(host.active()).toEqual([])
  })
})

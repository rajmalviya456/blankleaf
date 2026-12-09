import { describe, expect, it, vi } from 'vitest'
import { retryable } from './retryable'

describe('retryable', () => {
  it('loads once and hands every caller the same promise', async () => {
    const load = vi.fn(() => Promise.resolve(42))
    const get = retryable(load)
    const a = get()
    expect(get()).toBe(a)
    expect(await a).toBe(42)
    expect(await get()).toBe(42)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('doesn’t load until first asked', () => {
    const load = vi.fn(() => Promise.resolve(1))
    retryable(load)
    expect(load).not.toHaveBeenCalled()
  })

  it('passes a failure on, then loads again next time', async () => {
    const boom = new Error('offline')
    const load = vi.fn().mockRejectedValueOnce(boom).mockResolvedValueOnce('ok')
    const get = retryable<string>(load)
    await expect(get()).rejects.toBe(boom)
    await expect(get()).resolves.toBe('ok')
    await expect(get()).resolves.toBe('ok')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('callers waiting on a failed load all see the failure', async () => {
    const get = retryable(() => Promise.reject(new Error('x')))
    const [a, b] = [get(), get()]
    expect(a).toBe(b)
    await expect(a).rejects.toThrow('x')
  })
})

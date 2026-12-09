import { afterEach, describe, expect, it, vi } from 'vitest'
import { readLocal, writeLocal } from './safeStorage'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('safe localStorage', () => {
  it('reads and writes plain strings', () => {
    expect(readLocal('k')).toBeNull()
    writeLocal('k', 'yes')
    expect(localStorage.getItem('k')).toBe('yes')
    expect(readLocal('k')).toBe('yes')
  })

  it('reads nothing where storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(readLocal('k')).toBeNull()
  })

  it('drops a write storage refuses (blocked, or full)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    expect(() => writeLocal('k', 'yes')).not.toThrow()
  })
})

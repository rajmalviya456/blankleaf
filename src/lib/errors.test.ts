import { describe, expect, it } from 'vitest'
import { isDomError } from './errors'

describe('isDomError', () => {
  it('matches a DOMException by name', () => {
    expect(isDomError(new DOMException('closed', 'AbortError'), 'AbortError')).toBe(true)
    expect(isDomError(new DOMException('no', 'NotAllowedError'), 'AbortError')).toBe(false)
  })

  it('ignores other errors with the same name', () => {
    const e = new Error('closed')
    e.name = 'AbortError'
    expect(isDomError(e, 'AbortError')).toBe(false)
    expect(isDomError({ name: 'AbortError' }, 'AbortError')).toBe(false)
    expect(isDomError(null, 'AbortError')).toBe(false)
  })
})

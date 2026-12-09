import { describe, expect, it } from 'vitest'
import { livePadsLabel } from './useOwnedPads'

describe('livePadsLabel', () => {
  it('counts live pads, and says nothing for none', () => {
    expect(livePadsLabel(0)).toBeNull()
    expect(livePadsLabel(1)).toBe('1 live pad')
    expect(livePadsLabel(2)).toBe('2 live pads')
    // Plain digits, as before: no thousands separator.
    expect(livePadsLabel(1234)).toBe('1234 live pads')
  })
})

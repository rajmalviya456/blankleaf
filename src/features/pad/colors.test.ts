import { describe, expect, it } from 'vitest'
import { contrast } from '../../lib/color'
import { THEME_COLOR } from '../../lib/theme'
import { colorFor, PAD_COLORS } from './colors'

describe('pad colors', () => {
  it('has at least 8 distinct colors', () => {
    expect(PAD_COLORS.length).toBeGreaterThanOrEqual(8)
    expect(new Set(PAD_COLORS.map((c) => c.toLowerCase())).size).toBe(PAD_COLORS.length)
  })

  it.each(PAD_COLORS)('%s keeps 3:1 against the light and dark editor backgrounds', (c) => {
    expect(contrast(c, THEME_COLOR.light)).toBeGreaterThanOrEqual(3)
    expect(contrast(c, THEME_COLOR.dark)).toBeGreaterThanOrEqual(3)
  })

  it('gives every client a palette color, the same one each time', () => {
    for (const id of [0, 1, 7, 8, 123456789, 2 ** 32 - 1]) {
      expect(PAD_COLORS).toContain(colorFor(id))
      expect(colorFor(id)).toBe(colorFor(id))
    }
    expect(new Set([0, 1, 2, 3].map(colorFor)).size).toBe(4)
  })
})

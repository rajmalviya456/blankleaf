import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { whenLabel } from './whenLabel'

describe('whenLabel', () => {
  // New York put its clocks forward on Sunday 9 March 2025: that day was 23 hours long.
  beforeEach(() => vi.stubEnv('TZ', 'America/New_York'))
  afterEach(() => vi.unstubAllEnvs())

  it('says "Yesterday" for the calendar day before, across a clock change', () => {
    const now = new Date(2025, 2, 10, 0, 30).getTime()
    expect(whenLabel(new Date(2025, 2, 9, 12).getTime(), now)).toMatch(/^Yesterday/)
    expect(whenLabel(new Date(2025, 2, 8, 23, 45).getTime(), now)).not.toMatch(/^Yesterday/)
    expect(whenLabel(new Date(2025, 2, 10, 0, 5).getTime(), now)).toMatch(/^25 min ago/)
  })

  it('and when the clocks go back', () => {
    const now = new Date(2025, 10, 3, 23, 30).getTime()
    expect(whenLabel(new Date(2025, 10, 2, 0, 15).getTime(), now)).toMatch(/^Yesterday/)
    expect(whenLabel(new Date(2025, 10, 1, 23, 45).getTime(), now)).not.toMatch(/^Yesterday/)
  })
})

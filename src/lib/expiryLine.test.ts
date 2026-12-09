import { describe, expect, it } from 'vitest'
import { expiryLine } from './expiryLine'

const at = Date.UTC(2026, 10, 17, 14, 37)
const opts = { locale: 'en-US', timeZone: 'UTC' }

describe('expiryLine', () => {
  it('gives the date, the time and how long is left', () => {
    expect(expiryLine({ at, now: at - 300_000, ...opts })).toBe(
      'This link expires on Nov 17, 2026 at 2:37 PM (in 5 minutes).',
    )
  })

  it('counts in minutes, then hours, then days, and never less than a minute', () => {
    const left = (ms: number) => /\((.*)\)/.exec(expiryLine({ at, now: at - ms, ...opts }))![1]
    expect(left(1_000)).toBe('in 1 minute')
    expect(left(59 * 60_000)).toBe('in 59 minutes')
    expect(left(60 * 60_000)).toBe('in 1 hour')
    expect(left(5 * 3_600_000)).toBe('in 5 hours')
    expect(left(24 * 3_600_000)).toBe('in 1 day')
    expect(left(7 * 86_400_000)).toBe('in 7 days')
  })

  it('uses plain spaces, as chat apps prefer', () => {
    expect(expiryLine({ at, now: at - 60_000, ...opts })).not.toMatch(/[\u202f\u00a0]/)
  })
})

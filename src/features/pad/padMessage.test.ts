import { describe, expect, it } from 'vitest'
import { formatPadMessage } from './padMessage'

const now = Date.UTC(2026, 10, 17, 14, 32, 0)
const link = 'https://x.dev/blankleaf/#/p/abc.0.n.def'
const base = { link, now, locale: 'en-US', timeZone: 'UTC' }

describe('formatPadMessage', () => {
  it('has the link, and the password when there is one', () => {
    expect(formatPadMessage({ ...base, password: 'kq7m-x3vr-p9tz', exp: 0 })).toBe(
      `Hey! Join my live pad on Blankleaf so we can write in it together.\n\nOpen it: ${link}\nPassword: kq7m-x3vr-p9tz`,
    )
    expect(formatPadMessage({ ...base, password: null, exp: 0 })).not.toContain('Password')
  })

  it('says when the link expires, if it does', () => {
    const m = formatPadMessage({ ...base, password: null, exp: (now + 2 * 3_600_000) / 1000 })
    expect(m).toContain('This link expires on Nov 17, 2026 at 4:32 PM (in 2 hours).')
  })
})

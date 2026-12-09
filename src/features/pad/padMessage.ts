/** The ready-to-send text copied when a live pad starts, worded like a share's (share/message.ts). */
import { expiryLine } from '../../lib/expiryLine'

interface PadMessageOptions {
  link: string
  password: string | null
  /**
   * The pad needs a password that isn't at hand (it's never stored): the message says it's sent
   * separately, so whoever gets it knows to ask.
   */
  hasPassword?: boolean
  /** Expiry in epoch seconds, as in the link; 0 for none. */
  exp: number
  now: number
  locale?: string
  timeZone?: string
}

/** Never includes the title or the text. */
export function formatPadMessage(o: PadMessageOptions): string {
  const lines = [
    'Hey! Join my live pad on Blankleaf so we can write in it together.',
    '',
    `Open it: ${o.link}`,
  ]
  if (o.password) lines.push(`Password: ${o.password}`)
  else if (o.hasPassword) lines.push('It needs a password, which I’ll send you separately.')
  if (o.exp > 0) {
    const { now, locale, timeZone } = o
    lines.push('', expiryLine({ at: o.exp * 1000, now, locale, timeZone }))
  }
  return lines.join('\n')
}

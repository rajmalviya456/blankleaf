/** The ready-to-send text copied when a live pad starts, worded like a share's (share/message.ts). */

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

/** Some ICU builds put narrow/no-break spaces in times (e.g. before "PM"); chat apps prefer plain ones. */
const plainSpaces = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ')

function relative(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `in ${minutes} minute${minutes === 1 ? '' : 's'}`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `in ${hours} hour${hours === 1 ? '' : 's'}`
  const days = Math.round(hours / 24)
  return `in ${days} day${days === 1 ? '' : 's'}`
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
    const when = new Date(o.exp * 1000)
    const fmt = (opts: Intl.DateTimeFormatOptions) =>
      plainSpaces(new Intl.DateTimeFormat(o.locale, { ...opts, timeZone: o.timeZone }).format(when))
    const date = fmt({ dateStyle: 'medium' })
    const time = fmt({ timeStyle: 'short' })
    lines.push('', `This link expires on ${date} at ${time} (${relative(when.getTime() - o.now)}).`)
  }
  return lines.join('\n')
}

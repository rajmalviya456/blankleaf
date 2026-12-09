import { expiryLine } from '../../lib/expiryLine'

interface MessageOptions {
  link: string
  password: string | null
  expiresAt: number
  now: number
  locale?: string
  timeZone?: string
}

/** The ready-to-send text copied when a link is created (spec §5.1). Never includes the title. */
export function formatShareMessage(o: MessageOptions): string {
  const lines = ['Hey! A note was shared with you on Blankleaf.', '', `Open it: ${o.link}`]
  if (o.password) lines.push(`Password: ${o.password}`)
  const { now, locale, timeZone } = o
  lines.push('', expiryLine({ at: o.expiresAt, now, locale, timeZone }))
  return lines.join('\n')
}

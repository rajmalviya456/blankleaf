/** The expiry line of the ready-to-send text for a shared link or a live pad. */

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

/** "This link expires on <date> at <time> (in …)." for an expiry at `at` (epoch ms). */
export function expiryLine(o: { at: number; now: number; locale?: string; timeZone?: string }) {
  const when = new Date(o.at)
  const fmt = (opts: Intl.DateTimeFormatOptions) =>
    plainSpaces(new Intl.DateTimeFormat(o.locale, { ...opts, timeZone: o.timeZone }).format(when))
  return `This link expires on ${fmt({ dateStyle: 'medium' })} at ${fmt({ timeStyle: 'short' })} (${relative(o.at - o.now)}).`
}

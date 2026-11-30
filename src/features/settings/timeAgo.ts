import { relativeTime } from '../../lib/relativeTime'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ago = new Intl.RelativeTimeFormat('en-US')

/**
 * When something happened, to read in a sentence: "just now", "5 minutes ago", "3 hours ago",
 * "2 days ago", or the date once it's a week old: "on Nov 20".
 */
export function timeAgo(at: number, now: number): string {
  const diff = Math.max(0, now - at)
  if (diff < MIN) return 'just now'
  if (diff >= 7 * DAY) return `on ${relativeTime(at, now)}`
  const [unit, size] =
    diff >= DAY
      ? (['day', DAY] as const)
      : diff >= HOUR
        ? (['hour', HOUR] as const)
        : (['minute', MIN] as const)
  return ago.format(-Math.floor(diff / size), unit)
}

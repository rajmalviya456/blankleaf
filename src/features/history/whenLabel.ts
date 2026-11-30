const MIN = 60_000

/** "Just now", "12 min ago", "Today, 14:05", "Yesterday, 09:30" or a full date. */
export function whenLabel(at: number, now = Date.now()): string {
  const ago = now - at
  if (ago < MIN) return 'Just now'
  if (ago < 60 * MIN) return `${Math.floor(ago / MIN)} min ago`
  const d = new Date(at)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const day = (n: number) => new Date(n).toDateString()
  if (day(at) === day(now)) return `Today, ${time}`
  // The calendar day before: a day can be 23 or 25 hours long when the clocks change.
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day(at) === yesterday.toDateString()) return `Yesterday, ${time}`
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

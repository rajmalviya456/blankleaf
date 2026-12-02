/**
 * What to tell screen readers as a live pad changes (spec §6.7): who joins and leaves, and when
 * the pad connects, waits or ends. PadAnnouncer says it through a polite live region.
 *
 * A flapping connection (a browser joining and leaving every second) must not flood it: each
 * person is announced at most once per 10 seconds, by name and by browser, so neither a new
 * name nor a reload gets round it; each status word likewise. Whatever was held back is looked
 * at again once the 10 seconds are up and said only if it's still so, so the last word is how
 * things are, and a word overtaken by a newer status is dropped.
 *
 * Connecting and ending are said at once. Waiting (and dropping off the network) counts only
 * once it has lasted a moment: a guest passes through "waiting" on most opens and reconnects on
 * the way to live, and that isn't news. Someone leaving likewise: a browser that drops off and
 * is back within the moment never left.
 */

/** At most one announcement per person, or per status word, in this long. */
export const ANNOUNCE_GAP_MS = 10_000
/** How long waiting, being offline, or someone's being gone must last before it counts. */
export const STATUS_SETTLE_MS = 1500

/** The pad's state, as far as announcing goes; 'gone' and 'other' aren't announced. */
export type AnnouncedStatus = 'live' | 'waiting' | 'ended' | 'gone' | 'other'

export interface PresenceSnapshot {
  status: AnnouncedStatus
  /** The other people here, by awareness client: their names. */
  people: ReadonlyMap<number, string>
}

const STATUS_WORDS: Partial<Record<AnnouncedStatus, string>> = {
  live: 'Pad connected',
  waiting: 'Waiting for someone',
  ended: 'Sharing ended',
}

/** Statuses that count as soon as they come; the others must last STATUS_SETTLE_MS. */
const AT_ONCE: ReadonlySet<AnnouncedStatus> = new Set(['live', 'ended', 'gone'])

/**
 * Works out what to announce as a pad changes. The first snapshot is what was already so when
 * the note opened, which isn't news. Who is in the pad is known once it has been seen live, or
 * waiting for a moment (nobody else, then); before that, while it connects, who is there isn't
 * known, and the people already in the pad when it connects aren't news either. `say` is called
 * with each announcement.
 */
export function createPadAnnouncements(say: (text: string) => void, now = () => Date.now()) {
  /** What screen readers have been told (or knew to begin with). */
  let told: { status: AnnouncedStatus; people: Map<number, string> } | null = null
  /** Whether who is here has been seen, live or settled waiting: until then, who comes isn't news. */
  let peopleKnown = false
  /** When each person last seen (by awareness client) was first missed. */
  const missedSince = new Map<number, number>()
  let current: PresenceSnapshot | null = null
  /** When the current status came. */
  let since = 0
  /** When each name (`n:`), browser (`c:`) or status word (`s:`) was last announced. */
  const lastAt = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (!told || !current) return
    const known = told
    const t = now()
    let wait = Infinity
    /** Says `text` unless one of `keys` was said too recently; then it's looked at again later. */
    const tell = (keys: string[], text: string, limited = true) => {
      if (limited) {
        const until = Math.max(...keys.map((k) => (lastAt.get(k) ?? -Infinity) + ANNOUNCE_GAP_MS))
        if (until > t) {
          wait = Math.min(wait, until - t)
          return false
        }
      }
      for (const k of keys) lastAt.set(k, t)
      say(text)
      return true
    }

    const { people } = current
    // A status that hasn't lasted long enough yet: as far as announcing goes, nothing changed.
    let status = current.status
    const settled = AT_ONCE.has(status) || t - since >= STATUS_SETTLE_MS
    if (!settled) {
      wait = Math.min(wait, since + STATUS_SETTLE_MS - t)
      status = known.status
    }
    const words = status !== known.status ? STATUS_WORDS[status] : undefined
    // A change with nothing to say (offline, still connecting) is taken as known.
    if (!words) known.status = status
    const sayStatus = () => {
      // The end is said at once: nothing follows it.
      if (words && tell([`s:${status}`], words, status !== 'ended')) known.status = status
    }

    // Connected first, then who's here; who left, then waiting or ended.
    if (status === 'live') sayStatus()
    if (!peopleKnown || status === 'ended' || status === 'gone') {
      // Who was there when the pad was first seen live (or settled waiting) isn't news; nor is
      // everyone "leaving" because the pad ended (or this browser left).
      known.people = new Map(people)
      missedSince.clear()
      if (settled && (status === 'live' || status === 'waiting')) peopleKnown = true
    } else {
      const was = known.people
      // A browser that went and came back as a new client under the same name (a reload) is
      // the same person, still here.
      for (const [id, name] of [...was]) {
        if (people.has(id)) continue
        const back = [...people].find(([other, n]) => n === name && !was.has(other))
        if (back) {
          was.delete(id)
          was.set(back[0], name)
        }
      }
      for (const [id, name] of people) {
        const before = was.get(id)
        // A new name isn't announced: the people list has it.
        if (before !== undefined) was.set(id, name)
        else if (tell([`n:${name}`, `c:${id}`], `${name} joined`)) was.set(id, name)
      }
      for (const id of missedSince.keys())
        if (people.has(id) || !was.has(id)) missedSince.delete(id)
      for (const [id, name] of [...was]) {
        if (people.has(id)) continue
        // Gone only once they've been gone for a moment: a short drop-out isn't leaving.
        const missed = missedSince.get(id) ?? t
        missedSince.set(id, missed)
        if (t - missed < STATUS_SETTLE_MS) {
          wait = Math.min(wait, missed + STATUS_SETTLE_MS - t)
          continue
        }
        if (tell([`n:${name}`, `c:${id}`], `${name} left`)) {
          was.delete(id)
          missedSince.delete(id)
        }
      }
    }
    if (status !== 'live') sayStatus()

    for (const [k, at] of lastAt) if (t - at >= ANNOUNCE_GAP_MS) lastAt.delete(k)
    if (wait < Infinity) timer = setTimeout(flush, wait)
  }

  return {
    update(next: PresenceSnapshot) {
      if (next.status !== current?.status) since = now()
      current = next
      if (told) return flush()
      told = { status: next.status, people: new Map(next.people) }
      peopleKnown = next.status === 'live'
      // Waiting from the start: once it has lasted, it's known that nobody else is here.
      if (next.status === 'waiting') timer = setTimeout(flush, STATUS_SETTLE_MS)
    },
    dispose() {
      clearTimeout(timer)
      timer = undefined
    },
  }
}

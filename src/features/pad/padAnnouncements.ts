/**
 * What to tell screen readers as a live pad changes (spec §6.7): who joins and leaves, and when
 * the pad connects, waits or ends. PadAnnouncer says it through a polite live region.
 *
 * A flapping connection (a browser joining and leaving every second) must not flood it: each
 * person is announced at most once per 10 seconds, by name and by browser, so neither a new
 * name nor a reload gets round it; the same goes for the pad's own status. Whatever was held
 * back is said once the 10 seconds are up, if it's still so, so the last word is how things are.
 */

/** At most one announcement per person (or for the pad's status) in this long. */
export const ANNOUNCE_GAP_MS = 10_000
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

/**
 * Works out what to announce as a pad changes. The first snapshot is what was already so when
 * the note opened, which isn't news. `say` is called with each announcement.
 */
export function createPadAnnouncements(say: (text: string) => void, now = () => Date.now()) {
  /** What screen readers have been told (or knew to begin with). */
  let told: { status: AnnouncedStatus; people: Map<number, string> } | null = null
  let current: PresenceSnapshot | null = null
  /** When each name (`n:`), browser (`c:`) or the status was last announced. */
  const lastAt = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (!told || !current) return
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

    const known = told
    const { status, people } = current
    const words = status !== known.status ? STATUS_WORDS[status] : undefined
    // A change with nothing to say (offline, still connecting) is taken as known.
    if (!words) known.status = status
    const sayStatus = () => {
      // The end is said at once: nothing follows it.
      if (words && tell(['status'], words, status !== 'ended')) known.status = status
    }

    // Connected first, then who's here; who left, then waiting or ended.
    if (status === 'live') sayStatus()
    if (status === 'ended' || status === 'gone') {
      // Everyone "leaving" because the pad ended (or this browser left) isn't news of its own.
      known.people = new Map(people)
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
      for (const [id, name] of [...was])
        if (!people.has(id) && tell([`n:${name}`, `c:${id}`], `${name} left`)) was.delete(id)
    }
    if (status !== 'live') sayStatus()

    for (const [k, at] of lastAt) if (t - at >= ANNOUNCE_GAP_MS) lastAt.delete(k)
    if (wait < Infinity) timer = setTimeout(flush, wait)
  }

  return {
    update(next: PresenceSnapshot) {
      current = next
      if (!told) told = { status: next.status, people: new Map(next.people) }
      else flush()
    },
    dispose() {
      clearTimeout(timer)
      timer = undefined
    },
  }
}

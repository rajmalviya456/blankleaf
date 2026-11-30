/** Messages exchanged between a recipient and the sender's browser (spec §5.4). */
export type Hello = {
  type: 'hello'
  v: 1
  readToken: string
  /**
   * The recipient takes the note in parts (see Parts). A sender from before parts ignores this
   * and sends it whole, which recipients still accept.
   */
  parts?: true
}

export type Reply =
  | { type: 'share'; iv: string; ciphertext: string }
  | { type: 'denied' }
  | { type: 'expired' }
  | { type: 'stopped' }
  | { type: 'wait'; retryInMs: number }

/**
 * A note sent in parts, so a slow connection keeps showing signs of life rather than looking
 * stalled: `parts` in place of the `share` reply, then each `part` of the ciphertext in order,
 * which the recipient answers with `got`. Only for a recipient whose hello asked for it.
 */
export type Parts = { type: 'parts'; iv: string; count: number }
export type Part = { type: 'part'; i: number; data: string }
export type Got = { type: 'got'; i: number }

export type Message = Hello | Reply | Parts | Part | Got

/**
 * The most a note's ciphertext can be as text: a little over what the sender's 5 MB limit
 * (MAX_SNAPSHOT_BYTES in host.ts) takes in base64.
 */
export const MAX_CIPHERTEXT_CHARS = 8 * 1024 * 1024

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
/** A whole number from `min` to `max`. */
const isWhole = (x: unknown, min: number, max = Number.MAX_SAFE_INTEGER): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max

export function isHello(x: unknown): x is Hello {
  return isObj(x) && x.type === 'hello' && x.v === 1 && typeof x.readToken === 'string'
}

export function isReply(x: unknown): x is Reply {
  if (!isObj(x)) return false
  switch (x.type) {
    case 'share':
      return typeof x.iv === 'string' && typeof x.ciphertext === 'string'
    case 'wait':
      return typeof x.retryInMs === 'number'
    case 'denied':
    case 'expired':
    case 'stopped':
      return true
    default:
      return false
  }
}

export function isParts(x: unknown): x is Parts {
  return isObj(x) && x.type === 'parts' && typeof x.iv === 'string' && isWhole(x.count, 1, 100_000)
}

export function isPart(x: unknown): x is Part {
  return isObj(x) && x.type === 'part' && isWhole(x.i, 0) && typeof x.data === 'string'
}

export function isGot(x: unknown): x is Got {
  return isObj(x) && x.type === 'got' && isWhole(x.i, 0)
}

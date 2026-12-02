/** Messages exchanged between the browsers of a live pad. */
import type { CloseMsg } from './crypto'
import { MAX_PAD_BYTES } from './limits'

/** Plaintext over the connection: the handshake, then sealed messages (sometimes in parts). */
export type Wire =
  | { type: 'hi'; v: 1; nonce: string }
  | { type: 'proof'; proof: string }
  | { type: 'sealed'; iv: string; data: string }
  | { type: 'part'; id: string; i: number; n: number; data: string }

/** Inside `sealed`, as JSON. Binary values are base64url strings. */
export type Inner =
  | { type: 'hello'; role: 'active' | 'idle'; ownerSig?: string }
  | { type: 'sync1'; sv: string }
  | { type: 'sync2'; update: string }
  | { type: 'update'; update: string }
  | { type: 'aware'; update: string }
  | CloseMsg
  | { type: 'full' }
  | { type: 'too-large' }
  | { type: 'bye' }

export type PartMsg = Extract<Wire, { type: 'part' }>

/** Characters of `data` in one part, so each message stays well under the 64 KB cap. */
const PART_CHARS = 16_000
/** Characters of base64 for `bytes` bytes. */
const b64Chars = (bytes: number) => 4 * Math.ceil(bytes / 3)
/**
 * The most a sealed message can be as text. A Yjs payload of up to 5 MB is base64'd into the
 * inner JSON, and that JSON (with its other fields and the GCM tag) is sealed and base64'd again:
 * about 16/9 of the payload, plus a little for the fields, tag and iv.
 */
export const MAX_SEALED_CHARS = b64Chars(b64Chars(MAX_PAD_BYTES) + 1024) + 1024
/** The most parts one message can have; a bit more than MAX_SEALED_CHARS needs. */
const MAX_PARTS = Math.ceil(MAX_SEALED_CHARS / PART_CHARS) + 8
/** How many messages a peer may have part-way through at once, unless the collector says less. */
const MAX_IN_FLIGHT = 8

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
const isStr = (x: unknown): x is string => typeof x === 'string'
/** A whole number from `min` to `max`. */
const isWhole = (x: unknown, min: number, max = Number.MAX_SAFE_INTEGER): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max

export function isWire(x: unknown): x is Wire {
  if (!isObj(x)) return false
  switch (x.type) {
    case 'hi':
      return x.v === 1 && isStr(x.nonce)
    case 'proof':
      return isStr(x.proof)
    case 'sealed':
      return isStr(x.iv) && isStr(x.data)
    case 'part':
      return (
        isStr(x.id) &&
        isStr(x.data) &&
        isWhole(x.n, 1, MAX_PARTS) &&
        isWhole(x.i, 0, MAX_PARTS) &&
        x.i < x.n
      )
    default:
      return false
  }
}

export function isInner(x: unknown): x is Inner {
  if (!isObj(x)) return false
  switch (x.type) {
    case 'hello':
      return (
        (x.role === 'active' || x.role === 'idle') &&
        (x.ownerSig === undefined || isStr(x.ownerSig))
      )
    case 'sync1':
      return isStr(x.sv)
    case 'sync2':
    case 'update':
    case 'aware':
      return isStr(x.update)
    case 'closed':
      return isStr(x.padId) && isWhole(x.at, 0) && isStr(x.sig)
    case 'full':
    case 'too-large':
    case 'bye':
      return true
    default:
      return false
  }
}

let nextId = 0

/** One `sealed` message, or parts whose data joins up as `iv + '.' + data`. */
export function splitWire(sealed: { iv: string; data: string }): Wire[] {
  if (sealed.data.length <= PART_CHARS)
    return [{ type: 'sealed', iv: sealed.iv, data: sealed.data }]
  const whole = `${sealed.iv}.${sealed.data}`
  const id = `${Date.now().toString(36)}-${(nextId++).toString(36)}`
  const n = Math.ceil(whole.length / PART_CHARS)
  const parts: Wire[] = []
  for (let i = 0; i < n; i++) {
    parts.push({ type: 'part', id, i, n, data: whole.slice(i * PART_CHARS, (i + 1) * PART_CHARS) })
  }
  return parts
}

interface Collection {
  n: number
  next: number
  chars: number
  pieces: string[]
}

/** Puts parts back together, per message id, from one peer. */
export class PartCollector {
  private readonly collections = new Map<string, Collection>()

  private readonly maxChars: number

  private readonly maxInFlight: number

  /** At most `maxInFlight` messages part-way through at once, each up to `maxChars`. */
  constructor(maxChars: number, maxInFlight = MAX_IN_FLIGHT) {
    this.maxChars = maxChars
    this.maxInFlight = Math.min(maxInFlight, MAX_IN_FLIGHT)
  }

  /**
   * Returns the sealed message once its last part arrives, 'too-large' when the message grew past
   * the limit (and drops it), or null otherwise. Parts out of order drop their message.
   */
  add(p: PartMsg): { iv: string; data: string } | null | 'too-large' {
    let c = this.collections.get(p.id)
    if (p.i === 0) {
      // A new message with a used id replaces the old one.
      this.collections.delete(p.id)
      if (this.collections.size >= this.maxInFlight) return null
      c = { n: p.n, next: 0, chars: 0, pieces: [] }
      this.collections.set(p.id, c)
    }
    if (!c) return null
    if (p.n !== c.n || p.i !== c.next) {
      this.collections.delete(p.id)
      return null
    }
    c.chars += p.data.length
    if (c.chars > this.maxChars) {
      this.collections.delete(p.id)
      return 'too-large'
    }
    c.pieces.push(p.data)
    c.next++
    if (c.next < c.n) return null
    this.collections.delete(p.id)
    const whole = c.pieces.join('')
    const dot = whole.indexOf('.')
    if (dot < 0) return null
    return { iv: whole.slice(0, dot), data: whole.slice(dot + 1) }
  }
}

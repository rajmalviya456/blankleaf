import { fromB64url, toB64url } from '../share/b64'
import { PAD_HASH_PREFIX } from './padEntryGate'

export { PAD_HASH_PREFIX }
const KEY_BYTES = 32
const PUB_BYTES = 32

export interface PadLinkParts {
  /** Random 32-byte room key. */
  key: Uint8Array
  /** Expiry, seconds since the epoch; 0 means never. */
  exp: number
  hasPassword: boolean
  /** The owner's 32-byte public key. */
  ownerPub: Uint8Array
}

/** `<appUrl>#/p/<key>.<exp base36 or 0>.<p|n>.<ownerPub>` — everything after # stays in the browser. */
export function buildPadLink(appUrl: string, parts: PadLinkParts): string {
  const base = appUrl.split('#')[0]
  const exp = parts.exp > 0 ? parts.exp.toString(36) : '0'
  return `${base}${PAD_HASH_PREFIX}${toB64url(parts.key)}.${exp}.${parts.hasPassword ? 'p' : 'n'}.${toB64url(parts.ownerPub)}`
}

function decode(text: string, length: number): Uint8Array | null {
  try {
    const bytes = fromB64url(text)
    return bytes.length === length ? bytes : null
  } catch {
    return null
  }
}

export function parsePadHash(hash: string): PadLinkParts | null {
  if (!hash.startsWith(PAD_HASH_PREFIX)) return null
  const segments = hash.slice(PAD_HASH_PREFIX.length).split('.')
  if (segments.length !== 4) return null
  const [k, e, flag, o] = segments
  if (flag !== 'p' && flag !== 'n') return null
  if (!/^(0|[0-9a-z]{1,12})$/.test(e)) return null
  const exp = e === '0' ? 0 : parseInt(e, 36)
  if (!Number.isSafeInteger(exp) || exp < 0) return null
  const key = decode(k, KEY_BYTES)
  const ownerPub = decode(o, PUB_BYTES)
  if (!key || !ownerPub) return null
  return { key, exp, hasPassword: flag === 'p', ownerPub }
}

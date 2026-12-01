/**
 * Live pad crypto (spec §7.2, §7.4). Everything uses WebCrypto; nothing here touches the network.
 *
 *   K (32 random bytes, in the link)
 *   ├─ HKDF "pad"      → padId        (local identity; needs only K)
 *   ├─ HKDF "slot<i>"  → slot peer ids (who to connect to; needs only K)
 *   ├─ HKDF "salt"     → salt          (for PBKDF2)
 *   └─ ikm = K, or K ‖ PBKDF2(normalised password, salt, 600k) when the link has a password
 *        HKDF(ikm) "room"  → AES-256-GCM room key (seals every pad message)
 *        HKDF(ikm) "proof" → HMAC-SHA-256 key for the join handshake
 *
 * exp, the password flag and the owner's public key are bound into every derivation and into the
 * AAD, so an edited link derives different ids and keys and simply doesn't work.
 *
 * The owner's Ed25519 key signs the close message and answers owner challenges.
 */
import { fromB64url, toB64url } from '../share/b64'
import { base32, concat, hkdf, pbkdf2, timingSafeEqual } from '../share/crypto'
import { normalizePassword } from '../share/password'
import type { PadLinkParts } from './link'

/** More slot ids than the 8-browser cap, so idle browsers never keep an active one out. */
export const SLOT_COUNT = 16

export interface PadSecrets {
  padId: string
  /** SLOT_COUNT PeerJS ids. */
  slotIds: string[]
  /** AES-256-GCM, non-extractable. */
  roomKey: CryptoKey
  /** HMAC-SHA-256, non-extractable. */
  proofKey: CryptoKey
  aad: Uint8Array
}

export interface Sealed {
  iv: string
  data: string
}

export interface CloseMsg {
  type: 'closed'
  padId: string
  at: number
  sig: string
}

const enc = new TextEncoder()
const subtle = () => globalThis.crypto.subtle
/** Copy into a fresh ArrayBuffer-backed view (WebCrypto rejects views from other realms). */
const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b)

const VERSION = 'blankleaf-pad-v1'
const ED25519 = { name: 'Ed25519' } as const
const ED25519_PUB_BYTES = 32
const ED25519_SIG_BYTES = 64
const IV_BYTES = 12
const NONCE_BYTES = 16
const PROOF_BYTES = 32
/** Nonces are base64url, so they can't contain the `|` that separates signed fields. */
const NONCE_TEXT = /^[A-Za-z0-9_-]+$/

/**
 * Throws if the password doesn't match the link's flag: a missing or empty password for a
 * protected pad, or any password for an open one, would otherwise derive keys that don't work.
 */
export async function derivePadSecrets(
  parts: PadLinkParts,
  password: string | null,
): Promise<PadSecrets> {
  if (parts.hasPassword && !password) throw new Error('this pad needs a password')
  if (!parts.hasPassword && password !== null) throw new Error('this pad has no password')
  const { key, exp } = parts
  const bound = `${exp}|${parts.hasPassword ? 'p' : 'n'}|${toB64url(parts.ownerPub)}`
  const info = (what: string) => `${VERSION}|${what}|${bound}`

  const padId = base32(await hkdf(key, info('pad'), 16))
  const slotIds: string[] = []
  for (let i = 0; i < SLOT_COUNT; i++)
    slotIds.push('bpad-' + base32(await hkdf(key, info('slot' + i), 16)))

  let ikm: Uint8Array = key
  if (password) {
    const salt = await hkdf(key, info('salt'), 16)
    ikm = concat(key, await pbkdf2(normalizePassword(password), salt))
  }
  const roomKey = await subtle().importKey(
    'raw',
    await hkdf(ikm, info('room'), 32),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  )
  const proofKey = await subtle().importKey(
    'raw',
    await hkdf(ikm, info('proof'), 32),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
  return { padId, slotIds, roomKey, proofKey, aad: enc.encode(`${VERSION}|${bound}`) }
}

export async function seal(s: PadSecrets, plain: Uint8Array): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: buf(s.aad) },
    s.roomKey,
    buf(plain),
  )
  return { iv: toB64url(iv), data: toB64url(new Uint8Array(ct)) }
}

/** Throws on a wrong key, tampered data or invalid text (GCM authentication). */
export async function open(s: PadSecrets, sealed: Sealed): Promise<Uint8Array> {
  const iv = fromB64url(sealed.iv)
  if (iv.length !== IV_BYTES) throw new Error('invalid iv')
  const pt = await subtle().decrypt(
    { name: 'AES-GCM', iv: buf(iv), additionalData: buf(s.aad) },
    s.roomKey,
    buf(fromB64url(sealed.data)),
  )
  return new Uint8Array(pt)
}

export function newNonce(): string {
  return toB64url(crypto.getRandomValues(new Uint8Array(NONCE_BYTES)))
}

const proofText = (mine: string, theirs: string, dialer: boolean) =>
  `pad-proof|${dialer ? 'd' : 'a'}|${mine}|${theirs}`

/** Proof that this side knows K (+ password), bound to both nonces and its role. */
export async function makeProof(
  s: PadSecrets,
  mine: string,
  theirs: string,
  dialer: boolean,
): Promise<string> {
  if (!NONCE_TEXT.test(mine) || !NONCE_TEXT.test(theirs)) throw new Error('invalid nonce')
  const mac = await subtle().sign('HMAC', s.proofKey, enc.encode(proofText(mine, theirs, dialer)))
  return toB64url(new Uint8Array(mac))
}

/** Checks the peer's proof: made with the roles and nonces swapped. Never throws. */
export async function checkProof(
  s: PadSecrets,
  proof: string,
  mine: string,
  theirs: string,
  dialer: boolean,
): Promise<boolean> {
  try {
    const got = fromB64url(proof)
    if (got.length !== PROOF_BYTES) return false
    const want = fromB64url(await makeProof(s, theirs, mine, !dialer))
    return timingSafeEqual(got, want)
  } catch {
    return false
  }
}

/** A fresh Ed25519 pair; the private key can't be exported. */
export async function generateOwnerKeys(): Promise<{
  publicRaw: Uint8Array
  privateKey: CryptoKey
}> {
  const pair = (await subtle().generateKey(ED25519, false, ['sign', 'verify'])) as CryptoKeyPair
  const publicRaw = new Uint8Array(await subtle().exportKey('raw', pair.publicKey))
  return { publicRaw, privateKey: pair.privateKey }
}

async function sign(privateKey: CryptoKey, text: string): Promise<string> {
  return toB64url(new Uint8Array(await subtle().sign(ED25519, privateKey, enc.encode(text))))
}

/** Never throws: a malformed key or signature is simply not valid. */
async function verify(ownerPub: Uint8Array, sig: string, text: string): Promise<boolean> {
  try {
    if (ownerPub.length !== ED25519_PUB_BYTES) return false
    const bytes = fromB64url(sig)
    if (bytes.length !== ED25519_SIG_BYTES) return false
    const key = await subtle().importKey('raw', buf(ownerPub), ED25519, false, ['verify'])
    return await subtle().verify(ED25519, key, buf(bytes), enc.encode(text))
  } catch {
    return false
  }
}

const closeText = (padId: string, at: number) => `pad-close|${padId}|${at}`

export async function signClose(
  privateKey: CryptoKey,
  padId: string,
  at: number,
): Promise<CloseMsg> {
  return { type: 'closed', padId, at, sig: await sign(privateKey, closeText(padId, at)) }
}

/**
 * Checks the shape and the owner's signature. The caller still checks that `padId` is its own pad.
 */
export async function verifyClose(ownerPub: Uint8Array, msg: CloseMsg): Promise<boolean> {
  if (
    !msg ||
    msg.type !== 'closed' ||
    typeof msg.padId !== 'string' ||
    typeof msg.sig !== 'string' ||
    !Number.isSafeInteger(msg.at)
  )
    return false
  return verify(ownerPub, msg.sig, closeText(msg.padId, msg.at))
}

/** Answers a peer's challenge, proving this browser holds the owner's private key. */
export function signOwner(privateKey: CryptoKey, theirNonce: string): Promise<string> {
  return sign(privateKey, `pad-owner|${theirNonce}`)
}

export function verifyOwner(ownerPub: Uint8Array, sig: string, myNonce: string): Promise<boolean> {
  return verify(ownerPub, sig, `pad-owner|${myNonce}`)
}

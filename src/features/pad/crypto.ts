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
/** Nonces are base64url and ids are slot ids, so neither can contain the `|` between fields. */
const NONCE_TEXT = /^[A-Za-z0-9_-]+$/
const ID_TEXT = /^bpad-[a-z2-7]+$/

/** What every derivation is bound to: exp, the password flag and the owner's public key. */
const boundOf = (parts: PadLinkParts) =>
  `${parts.exp}|${parts.hasPassword ? 'p' : 'n'}|${toB64url(parts.ownerPub)}`

/** The ids and AAD, which need only the link (no password). */
async function deriveIds(parts: PadLinkParts) {
  const bound = boundOf(parts)
  const info = (what: string) => `${VERSION}|${what}|${bound}`
  const padId = base32(await hkdf(parts.key, info('pad'), 16))
  const slotIds: string[] = []
  for (let i = 0; i < SLOT_COUNT; i++)
    slotIds.push('bpad-' + base32(await hkdf(parts.key, info('slot' + i), 16)))
  return { padId, slotIds, info, aad: enc.encode(`${VERSION}|${bound}`) }
}

/**
 * Throws if the password doesn't match the link's flag: a missing password (or one that is only
 * spaces and hyphens) for a protected pad, or any password for an open one, would otherwise derive
 * keys that don't work.
 */
export async function derivePadSecrets(
  parts: PadLinkParts,
  password: string | null,
): Promise<PadSecrets> {
  if (parts.hasPassword && !normalizePassword(password ?? ''))
    throw new Error('this pad needs a password')
  if (!parts.hasPassword && password !== null) throw new Error('this pad has no password')
  const { key } = parts
  const { padId, slotIds, info, aad } = await deriveIds(parts)

  let ikm: Uint8Array = key
  if (password !== null) {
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
  return { padId, slotIds, roomKey, proofKey, aad }
}

/** The pad's local id: needs only the link, never the password. */
export async function derivePadId(parts: PadLinkParts): Promise<string> {
  return (await deriveIds(parts)).padId
}

/**
 * The secrets again from the link and the stored derived keys, with no password: how a browser
 * rejoins a password pad after a reload (spec §7.5).
 */
export async function restorePadSecrets(
  parts: PadLinkParts,
  keys: { roomKey: CryptoKey; proofKey: CryptoKey },
): Promise<PadSecrets> {
  const { padId, slotIds, aad } = await deriveIds(parts)
  return { padId, slotIds, roomKey: keys.roomKey, proofKey: keys.proofKey, aad }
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

/** Both peers' slot ids and nonces for one handshake, from this side's point of view. */
export interface ProofParams {
  dialer: boolean
  myId: string
  theirId: string
  mine: string
  theirs: string
}

/** Throws unless the ids are slot ids and the nonces base64url, so the signed text is unambiguous. */
function checkFields(ids: string[], nonces: string[]): void {
  if (!ids.every((id) => ID_TEXT.test(id))) throw new Error('invalid peer id')
  if (!nonces.every((n) => NONCE_TEXT.test(n))) throw new Error('invalid nonce')
}

/** `pad-proof|<prover's role>|<proverId>|<verifierId>|<proverNonce>|<verifierNonce>` */
async function proofMac(
  s: PadSecrets,
  dialer: boolean,
  proverId: string,
  verifierId: string,
  proverNonce: string,
  verifierNonce: string,
): Promise<Uint8Array> {
  checkFields([proverId, verifierId], [proverNonce, verifierNonce])
  const text = `pad-proof|${dialer ? 'd' : 'a'}|${proverId}|${verifierId}|${proverNonce}|${verifierNonce}`
  return new Uint8Array(await subtle().sign('HMAC', s.proofKey, enc.encode(text)))
}

/**
 * Proof that this side knows K (+ password), bound to its role, both slot ids and both nonces,
 * so it can't be replayed on another connection or reflected back to the peer that made it.
 */
export async function makeProof(s: PadSecrets, o: ProofParams): Promise<string> {
  return toB64url(await proofMac(s, o.dialer, o.myId, o.theirId, o.mine, o.theirs))
}

/** Checks the peer's proof: made by `theirId` in the other role, for `myId`. Never throws. */
export async function checkProof(s: PadSecrets, proof: string, o: ProofParams): Promise<boolean> {
  try {
    if (o.theirId === o.myId) return false
    const got = fromB64url(proof)
    if (got.length !== PROOF_BYTES) return false
    const want = await proofMac(s, !o.dialer, o.theirId, o.myId, o.theirs, o.mine)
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
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('invalid close time')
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
    !Number.isSafeInteger(msg.at) ||
    msg.at < 0
  )
    return false
  return verify(ownerPub, msg.sig, closeText(msg.padId, msg.at))
}

/** Who answers an owner challenge (the owner's slot id), for whom, and that peer's nonce. */
export interface OwnerParams {
  signerId: string
  verifierId: string
  nonce: string
}

const ownerText = (o: OwnerParams) => {
  checkFields([o.signerId, o.verifierId], [o.nonce])
  return `pad-owner|${o.signerId}|${o.verifierId}|${o.nonce}`
}

/**
 * Answers a peer's challenge, proving this browser holds the owner's private key. Bound to both
 * slot ids, so a signature relayed to a different peer doesn't verify. Throws on invalid fields.
 */
export async function signOwner(privateKey: CryptoKey, o: OwnerParams): Promise<string> {
  return sign(privateKey, ownerText(o))
}

/** Never throws: invalid fields or a bad signature are simply not valid. */
export async function verifyOwner(
  ownerPub: Uint8Array,
  sig: string,
  o: OwnerParams,
): Promise<boolean> {
  try {
    if (o.signerId === o.verifierId) return false
    return await verify(ownerPub, sig, ownerText(o))
  } catch {
    return false
  }
}

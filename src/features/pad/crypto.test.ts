import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fromB64url, toB64url } from '../share/b64'
import { __setPbkdf2Iterations, PBKDF2_ITERATIONS } from '../share/crypto'
import {
  checkProof,
  derivePadSecrets,
  generateOwnerKeys,
  makeProof,
  newNonce,
  open,
  seal,
  signClose,
  signOwner,
  SLOT_COUNT,
  verifyClose,
  verifyOwner,
  type PadSecrets,
} from './crypto'
import type { PadLinkParts } from './link'

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill)
const P: PadLinkParts = { key: bytes(32, 1), exp: 0, hasPassword: false, ownerPub: bytes(32, 2) }
const PW: PadLinkParts = { ...P, exp: 1_900_000_000, hasPassword: true }

beforeAll(() => __setPbkdf2Iterations(1000))
afterAll(() => __setPbkdf2Iterations(PBKDF2_ITERATIONS))

describe('derivePadSecrets', () => {
  it('derives the same ids and keys from the same link and password', async () => {
    const a = await derivePadSecrets(PW, 'pw-12345678')
    const b = await derivePadSecrets(PW, 'pw-12345678')
    expect(a.padId).toBe(b.padId)
    expect(a.slotIds).toEqual(b.slotIds)
    expect(a.slotIds).toHaveLength(16)
    expect(SLOT_COUNT).toBe(16)
    expect(new Set(a.slotIds).size).toBe(16)
    for (const id of a.slotIds) expect(id).toMatch(/^bpad-[a-z2-7]{26}$/)
    expect(await open(b, await seal(a, bytes(10, 7)))).toEqual(bytes(10, 7))
  })

  it('works without a password', async () => {
    const a = await derivePadSecrets(P, null)
    const b = await derivePadSecrets(P, null)
    expect(b.slotIds).toEqual(a.slotIds)
    expect(await open(b, await seal(a, bytes(3, 9)))).toEqual(bytes(3, 9))
  })

  it('slot ids and padId need only the key; a wrong password cannot open', async () => {
    const a = await derivePadSecrets(PW, 'right-pass')
    const b = await derivePadSecrets(PW, 'wrong-pass')
    expect(b.slotIds).toEqual(a.slotIds)
    expect(b.padId).toBe(a.padId)
    await expect(open(b, await seal(a, bytes(4, 1)))).rejects.toThrow()
  })

  it('treats spacing, hyphens and Unicode forms in the password alike', async () => {
    const a = await derivePadSecrets(PW, 'abcd-efgh-jkmé')
    const b = await derivePadSecrets(PW, 'abcd efgh jkmé')
    expect(await open(b, await seal(a, bytes(2, 5)))).toEqual(bytes(2, 5))
  })

  it('a different key derives different ids', async () => {
    const a = await derivePadSecrets(P, null)
    const b = await derivePadSecrets({ ...P, key: bytes(32, 9) }, null)
    expect(b.padId).not.toBe(a.padId)
    expect(b.slotIds.some((id) => a.slotIds.includes(id))).toBe(false)
  })

  it.each(['exp', 'hasPassword', 'ownerPub'] as const)(
    'an edited %s derives different slots and keys',
    async (field) => {
      const base = await derivePadSecrets(PW, 'pw-12345678')
      const edited: PadLinkParts =
        field === 'exp'
          ? { ...PW, exp: PW.exp + 1 }
          : field === 'hasPassword'
            ? { ...PW, hasPassword: false }
            : { ...PW, ownerPub: bytes(32, 8) }
      const other = await derivePadSecrets(edited, field === 'hasPassword' ? null : 'pw-12345678')
      expect(other.padId).not.toBe(base.padId)
      expect(other.slotIds.some((id) => base.slotIds.includes(id))).toBe(false)
      await expect(open(other, await seal(base, bytes(4, 1)))).rejects.toThrow()
      const p = await makeProof(base, 'n1', 'n2', true)
      expect(await checkProof(other, p, 'n2', 'n1', false)).toBe(false)
    },
  )

  it('refuses a password the link does not expect, and a missing one it does', async () => {
    await expect(derivePadSecrets(PW, null)).rejects.toThrow()
    await expect(derivePadSecrets(PW, '')).rejects.toThrow()
    await expect(derivePadSecrets(P, 'pw-12345678')).rejects.toThrow()
  })

  it('makes keys that cannot be exported', async () => {
    const s = await derivePadSecrets(PW, 'pw-12345678')
    expect(s.roomKey.extractable).toBe(false)
    expect(s.proofKey.extractable).toBe(false)
    expect(s.roomKey.algorithm.name).toBe('AES-GCM')
    expect(s.proofKey.algorithm.name).toBe('HMAC')
  })
})

describe('seal and open', () => {
  let s: PadSecrets
  beforeAll(async () => {
    s = await derivePadSecrets(P, null)
  })

  it('uses a fresh IV each time and base64url text', async () => {
    const a = await seal(s, bytes(8, 1))
    const b = await seal(s, bytes(8, 1))
    expect(a.iv).not.toBe(b.iv)
    expect(a.iv).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(a.data).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(fromB64url(a.iv)).toHaveLength(12)
  })

  it('throws on tampered data, a swapped IV or invalid text', async () => {
    const sealed = await seal(s, bytes(8, 1))
    const data = fromB64url(sealed.data)
    data[0] ^= 1
    await expect(open(s, { ...sealed, data: toB64url(data) })).rejects.toThrow()
    const other = await seal(s, bytes(8, 1))
    await expect(open(s, { ...sealed, iv: other.iv })).rejects.toThrow()
    await expect(open(s, { ...sealed, iv: '!!' })).rejects.toThrow()
  })
})

describe('newNonce', () => {
  it('is 16 random bytes as base64url', () => {
    const a = newNonce()
    expect(fromB64url(a)).toHaveLength(16)
    expect(newNonce()).not.toBe(a)
  })
})

describe('join proofs', () => {
  let a: PadSecrets
  let wrongPw: PadSecrets
  beforeAll(async () => {
    a = await derivePadSecrets(PW, 'right-pass')
    wrongPw = await derivePadSecrets(PW, 'wrong-pass')
  })

  it('proofs verify only with matching keys, nonces and roles', async () => {
    const p = await makeProof(a, 'n1', 'n2', true)
    expect(await checkProof(a, p, 'n2', 'n1', false)).toBe(true)
    expect(await checkProof(a, p, 'n2', 'n1', true)).toBe(false) // role swapped
    expect(await checkProof(a, p, 'n3', 'n1', false)).toBe(false) // replayed against fresh nonce
    expect(await checkProof(wrongPw, p, 'n2', 'n1', false)).toBe(false)
  })

  it('both sides of a handshake accept each other', async () => {
    const dialer = newNonce()
    const acceptor = newNonce()
    const fromDialer = await makeProof(a, dialer, acceptor, true)
    const fromAcceptor = await makeProof(a, acceptor, dialer, false)
    expect(await checkProof(a, fromDialer, acceptor, dialer, false)).toBe(true)
    expect(await checkProof(a, fromAcceptor, dialer, acceptor, true)).toBe(true)
    // A proof reflected back at its maker does not pass.
    expect(await checkProof(a, fromDialer, dialer, acceptor, true)).toBe(false)
  })

  it('rejects malformed proofs and nonces without throwing', async () => {
    const p = await makeProof(a, 'n1', 'n2', true)
    expect(await checkProof(a, 'not base64!', 'n2', 'n1', false)).toBe(false)
    expect(await checkProof(a, p.slice(0, 10), 'n2', 'n1', false)).toBe(false)
    expect(await checkProof(a, p, 'n2', 'n1|x', false)).toBe(false)
    await expect(makeProof(a, 'n1', 'n2|d', true)).rejects.toThrow()
  })
})

describe('owner signatures', () => {
  it('a close signed by the owner verifies; a forged or edited one does not', async () => {
    const owner = await generateOwnerKeys()
    const other = await generateOwnerKeys()
    const msg = await signClose(owner.privateKey, 'pad1', 1000)
    expect(msg).toMatchObject({ type: 'closed', padId: 'pad1', at: 1000 })
    expect(await verifyClose(owner.publicRaw, msg)).toBe(true)
    expect(await verifyClose(owner.publicRaw, { ...msg, at: 1001 })).toBe(false)
    expect(await verifyClose(owner.publicRaw, { ...msg, padId: 'pad2' })).toBe(false)
    expect(
      await verifyClose(owner.publicRaw, await signClose(other.privateKey, 'pad1', 1000)),
    ).toBe(false)
    expect(owner.publicRaw).toHaveLength(32)
  })

  it('rejects malformed closes and keys without throwing', async () => {
    const owner = await generateOwnerKeys()
    const msg = await signClose(owner.privateKey, 'pad1', 1000)
    expect(await verifyClose(owner.publicRaw, { ...msg, sig: 'bad sig!' })).toBe(false)
    expect(await verifyClose(owner.publicRaw, { ...msg, sig: msg.sig.slice(0, 20) })).toBe(false)
    expect(await verifyClose(bytes(31, 1), msg)).toBe(false)
    expect(
      await verifyClose(owner.publicRaw, { ...msg, type: 'other' } as unknown as typeof msg),
    ).toBe(false)
    expect(
      await verifyClose(owner.publicRaw, { ...msg, at: '1000' } as unknown as typeof msg),
    ).toBe(false)
  })

  it('keeps the private key non-extractable', async () => {
    const owner = await generateOwnerKeys()
    expect(owner.privateKey.extractable).toBe(false)
    expect(owner.privateKey.algorithm.name).toBe('Ed25519')
  })

  it('an owner signature over a nonce verifies only for that nonce and key', async () => {
    const owner = await generateOwnerKeys()
    const other = await generateOwnerKeys()
    const nonce = newNonce()
    const sig = await signOwner(owner.privateKey, nonce)
    expect(await verifyOwner(owner.publicRaw, sig, nonce)).toBe(true)
    expect(await verifyOwner(owner.publicRaw, sig, newNonce())).toBe(false)
    expect(await verifyOwner(other.publicRaw, sig, nonce)).toBe(false)
    expect(
      await verifyOwner(owner.publicRaw, await signOwner(other.privateKey, nonce), nonce),
    ).toBe(false)
    expect(await verifyOwner(owner.publicRaw, 'bad!', nonce)).toBe(false)
  })

  it('a close signature cannot pass as an owner signature', async () => {
    const owner = await generateOwnerKeys()
    const msg = await signClose(owner.privateKey, 'x', 1)
    expect(await verifyOwner(owner.publicRaw, msg.sig, 'x|1')).toBe(false)
  })
})

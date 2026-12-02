import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fromB64url, toB64url } from '../share/b64'
import { __setPbkdf2Iterations, PBKDF2_ITERATIONS } from '../share/crypto'
import {
  checkProof,
  derivePadId,
  derivePadSecrets,
  restorePadSecrets,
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
const ID_D = 'bpad-dddddddd'
const ID_A = 'bpad-aaaaaaaa'
/** The dialer's view of a handshake, and the acceptor's view of the same one. */
const D_TO_A = { dialer: true, myId: ID_D, theirId: ID_A, mine: 'n1', theirs: 'n2' }
const A_FROM_D = { dialer: false, myId: ID_A, theirId: ID_D, mine: 'n2', theirs: 'n1' }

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

  it('restores the secrets of a password pad from its stored keys, without the password', async () => {
    const a = await derivePadSecrets(PW, 'right-pass')
    const r = await restorePadSecrets(PW, { roomKey: a.roomKey, proofKey: a.proofKey })
    expect(r.padId).toBe(a.padId)
    expect(await derivePadId(PW)).toBe(a.padId)
    expect(r.slotIds).toEqual(a.slotIds)
    expect(r.aad).toEqual(a.aad)
    expect(await open(r, await seal(a, bytes(5, 3)))).toEqual(bytes(5, 3))
    // Bound to the link like every derivation: an edited link restores nothing useful.
    const edited = await restorePadSecrets({ ...PW, exp: 99 }, a)
    expect(edited.padId).not.toBe(a.padId)
    await expect(open(edited, await seal(a, bytes(2, 2)))).rejects.toThrow()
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
      const p = await makeProof(base, D_TO_A)
      expect(await checkProof(other, p, A_FROM_D)).toBe(false)
    },
  )

  it('refuses a password the link does not expect, and a missing one it does', async () => {
    await expect(derivePadSecrets(PW, null)).rejects.toThrow()
    await expect(derivePadSecrets(PW, '')).rejects.toThrow()
    await expect(derivePadSecrets(PW, ' - \t- ')).rejects.toThrow() // normalizes to ''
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

  it('proofs verify only with matching keys, nonces, roles and ids', async () => {
    const p = await makeProof(a, D_TO_A)
    expect(await checkProof(a, p, A_FROM_D)).toBe(true)
    expect(await checkProof(a, p, { ...A_FROM_D, dialer: true })).toBe(false) // role swapped
    expect(await checkProof(a, p, { ...A_FROM_D, mine: 'n3' })).toBe(false) // replayed on a fresh nonce
    expect(await checkProof(a, p, { ...A_FROM_D, myId: 'bpad-cccccccc' })).toBe(false) // relayed
    expect(await checkProof(a, p, { ...A_FROM_D, theirId: 'bpad-cccccccc' })).toBe(false)
    expect(await checkProof(wrongPw, p, A_FROM_D)).toBe(false)
  })

  it('both sides of a handshake accept each other', async () => {
    const d = { dialer: true, myId: ID_D, theirId: ID_A, mine: newNonce(), theirs: newNonce() }
    const acc = { dialer: false, myId: ID_A, theirId: ID_D, mine: d.theirs, theirs: d.mine }
    expect(await checkProof(a, await makeProof(a, d), acc)).toBe(true)
    expect(await checkProof(a, await makeProof(a, acc), d)).toBe(true)
    // A proof reflected back at its maker does not pass.
    expect(await checkProof(a, await makeProof(a, d), d)).toBe(false)
  })

  it('a member reflecting its own proof over a second connection does not get in', async () => {
    // Member M (slot ID_A) dials outsider X (slot ID_D) on conn1 and, in parallel, X dials M on
    // conn2. X has the link but not the password, so it can't make proofs itself.
    const m = ID_A
    const x = ID_D
    const nA1 = newNonce() // M's nonce on conn1, where M dials
    // conn2: X dials M and sends nA1 as its own nonce; M answers with nA2 and its proof.
    const nA2 = newNonce()
    const conn2 = { dialer: false, myId: m, theirId: x, mine: nA2, theirs: nA1 }
    const mProof = await makeProof(a, conn2)
    // conn1: X sends nA2 as its nonce and replays M's proof from conn2.
    const conn1 = { dialer: true, myId: m, theirId: x, mine: nA1, theirs: nA2 }
    expect(await checkProof(a, mProof, conn1)).toBe(false)
    // Even if X claims M's own slot id, M refuses a peer with its own id.
    expect(await checkProof(a, mProof, { ...conn1, theirId: m })).toBe(false)
    // An outsider's own attempt (wrong password) fails too.
    const xProof = await makeProof(wrongPw, {
      dialer: false,
      myId: x,
      theirId: m,
      mine: nA2,
      theirs: nA1,
    })
    expect(await checkProof(a, xProof, conn1)).toBe(false)
  })

  it("refuses a peer that claims the verifier's own id, even with a valid proof", async () => {
    const same = { dialer: true, myId: ID_A, theirId: ID_A, mine: 'n1', theirs: 'n2' }
    const p = await makeProof(a, { ...same, dialer: false, mine: 'n2', theirs: 'n1' })
    expect(await checkProof(a, p, same)).toBe(false)
  })

  it('rejects malformed proofs, nonces and ids without throwing', async () => {
    const p = await makeProof(a, D_TO_A)
    expect(await checkProof(a, 'not base64!', A_FROM_D)).toBe(false)
    expect(await checkProof(a, p.slice(0, 10), A_FROM_D)).toBe(false)
    expect(await checkProof(a, p, { ...A_FROM_D, theirs: 'n1|x' })).toBe(false)
    expect(await checkProof(a, p, { ...A_FROM_D, theirId: 'bpad-ABC' })).toBe(false)
    expect(await checkProof(a, p, { ...A_FROM_D, theirId: 'npz-aaaa' })).toBe(false)
    await expect(makeProof(a, { ...D_TO_A, theirs: 'n2|d' })).rejects.toThrow()
    await expect(makeProof(a, { ...D_TO_A, myId: 'bpad-a|b' })).rejects.toThrow()
    await expect(makeProof(a, { ...D_TO_A, myId: '' })).rejects.toThrow()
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

  it('refuses to sign a close with an invalid time', async () => {
    const owner = await generateOwnerKeys()
    for (const at of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      await expect(signClose(owner.privateKey, 'pad1', at)).rejects.toThrow()
    expect((await signClose(owner.privateKey, 'pad1', 0)).at).toBe(0)
  })

  it('keeps the private key non-extractable', async () => {
    const owner = await generateOwnerKeys()
    expect(owner.privateKey.extractable).toBe(false)
    expect(owner.privateKey.algorithm.name).toBe('Ed25519')
  })

  it('an owner signature over a nonce verifies only for that nonce, key and pair of ids', async () => {
    const owner = await generateOwnerKeys()
    const other = await generateOwnerKeys()
    const o = { signerId: ID_A, verifierId: ID_D, nonce: newNonce() }
    const sig = await signOwner(owner.privateKey, o)
    expect(await verifyOwner(owner.publicRaw, sig, o)).toBe(true)
    expect(await verifyOwner(owner.publicRaw, sig, { ...o, nonce: newNonce() })).toBe(false)
    expect(await verifyOwner(other.publicRaw, sig, o)).toBe(false)
    expect(await verifyOwner(owner.publicRaw, await signOwner(other.privateKey, o), o)).toBe(false)
    expect(await verifyOwner(owner.publicRaw, 'bad!', o)).toBe(false)
  })

  it('an owner signature made for one verifier does not verify for another (relay)', async () => {
    const owner = await generateOwnerKeys()
    const nonce = newNonce()
    // A relay in the middle forwards Y's nonce to the owner as if it came from X.
    const sig = await signOwner(owner.privateKey, { signerId: ID_A, verifierId: ID_D, nonce })
    const forY = { signerId: ID_A, verifierId: 'bpad-yyyyyyyy', nonce }
    expect(await verifyOwner(owner.publicRaw, sig, forY)).toBe(false)
    expect(await verifyOwner(owner.publicRaw, sig, { ...forY, signerId: 'bpad-zzzzzzzz' })).toBe(
      false,
    )
  })

  it('rejects invalid owner-signature fields', async () => {
    const owner = await generateOwnerKeys()
    const o = { signerId: ID_A, verifierId: ID_D, nonce: newNonce() }
    await expect(signOwner(owner.privateKey, { ...o, nonce: 'a|b' })).rejects.toThrow()
    await expect(signOwner(owner.privateKey, { ...o, verifierId: 'X' })).rejects.toThrow()
    const sig = await signOwner(owner.privateKey, o)
    expect(await verifyOwner(owner.publicRaw, sig, { ...o, nonce: 'a|b' })).toBe(false)
    expect(await verifyOwner(owner.publicRaw, sig, { ...o, verifierId: ID_A })).toBe(false)
  })

  it('a close signature cannot pass as an owner signature', async () => {
    const owner = await generateOwnerKeys()
    const msg = await signClose(owner.privateKey, 'x', 1)
    expect(
      await verifyOwner(owner.publicRaw, msg.sig, { signerId: ID_A, verifierId: ID_D, nonce: 'x' }),
    ).toBe(false)
  })
})

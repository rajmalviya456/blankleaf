import { describe, expect, it } from 'vitest'
import { toB64url } from '../share/b64'
import { buildPadLink, parsePadHash } from './link'

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill)
const b32 = toB64url(bytes(32, 3))
const b31 = toB64url(bytes(31, 3))

describe('pad link', () => {
  it('round-trips a link with no expiry', () => {
    const parts = { key: bytes(32, 1), exp: 0, hasPassword: false, ownerPub: bytes(32, 2) }
    const link = buildPadLink('https://x.test/blankleaf/#/old', parts)
    expect(link.startsWith('https://x.test/blankleaf/#/p/')).toBe(true)
    expect(parsePadHash(new URL(link).hash)).toEqual(parts)
  })

  it('round-trips an expiry and password flag', () => {
    const parts = {
      key: bytes(32, 7),
      exp: 1_900_000_000,
      hasPassword: true,
      ownerPub: bytes(32, 9),
    }
    const link = buildPadLink('https://x.test/', parts)
    expect(parsePadHash(new URL(link).hash)).toEqual(parts)
  })

  it.each([
    '#/p/',
    '#/s/abc.1.n',
    '#/p/a.b.c',
    `#/p/${b32}.0.x.${b32}`,
    `#/p/${b31}.0.n.${b32}`,
    `#/p/${b32}.0.n.${b31}`,
    `#/p/${b32}.ZZ.n.${b32}`,
    `#/p/${b32}.0.n.${b32}.extra`,
  ])('rejects %s', (h) => expect(parsePadHash(h)).toBeNull())
})

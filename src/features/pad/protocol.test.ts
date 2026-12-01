import { describe, expect, it } from 'vitest'
import { MAX_PAD_BYTES } from './limits'
import { MAX_SEALED_CHARS, PartCollector, isInner, isWire, splitWire } from './protocol'

type PartMsg = { type: 'part'; id: string; i: number; n: number; data: string }
const part = (id: string, i: number, n: number, data = 'x'): PartMsg => ({
  type: 'part',
  id,
  i,
  n,
  data,
})

describe('pad protocol validators', () => {
  it('accepts each well-formed message and rejects malformed ones', () => {
    expect(isWire({ type: 'hi', v: 1, nonce: 'abc' })).toBe(true)
    expect(isWire({ type: 'hi', v: 2, nonce: 'abc' })).toBe(false)
    expect(isWire({ type: 'part', id: 'x', i: 3, n: 2, data: '' })).toBe(false)
    expect(isInner({ type: 'closed', padId: 'p', at: 1, sig: 's' })).toBe(true)
    expect(isInner({ type: 'update', update: 5 })).toBe(false)
    expect(isInner({ type: 'hello', role: 'boss' })).toBe(false)
  })

  it('validates wire fields strictly', () => {
    expect(isWire({ type: 'proof', proof: 'p' })).toBe(true)
    expect(isWire({ type: 'proof', proof: 1 })).toBe(false)
    expect(isWire({ type: 'sealed', iv: 'a', data: 'b' })).toBe(true)
    expect(isWire({ type: 'sealed', iv: 'a' })).toBe(false)
    expect(isWire({ type: 'part', id: 'x', i: 0, n: 2, data: 'd' })).toBe(true)
    expect(isWire({ type: 'part', id: 'x', i: 0.5, n: 2, data: 'd' })).toBe(false)
    expect(isWire({ type: 'part', id: 'x', i: -1, n: 2, data: 'd' })).toBe(false)
    expect(isWire({ type: 'part', id: 'x', i: 0, n: 1e12, data: 'd' })).toBe(false)
    expect(isWire({ type: 'part', id: 'x', i: 0, n: 0, data: 'd' })).toBe(false)
    expect(isWire({ type: 'part', id: 1, i: 0, n: 2, data: 'd' })).toBe(false)
    expect(isWire(null)).toBe(false)
    expect(isWire('hi')).toBe(false)
    expect(isWire({ type: 'nope' })).toBe(false)
  })

  it('validates inner messages', () => {
    expect(isInner({ type: 'hello', role: 'active' })).toBe(true)
    expect(isInner({ type: 'hello', role: 'idle', ownerSig: 's' })).toBe(true)
    expect(isInner({ type: 'hello', role: 'idle', ownerSig: 5 })).toBe(false)
    expect(isInner({ type: 'sync1', sv: 'a' })).toBe(true)
    expect(isInner({ type: 'sync1' })).toBe(false)
    expect(isInner({ type: 'sync2', update: 'a' })).toBe(true)
    expect(isInner({ type: 'update', update: 'a' })).toBe(true)
    expect(isInner({ type: 'aware', update: 'a' })).toBe(true)
    expect(isInner({ type: 'aware', update: null })).toBe(false)
    expect(isInner({ type: 'closed', padId: 'p', at: 1.5, sig: 's' })).toBe(false)
    expect(isInner({ type: 'closed', padId: 'p', at: 1, sig: 2 })).toBe(false)
    expect(isInner({ type: 'full' })).toBe(true)
    expect(isInner({ type: 'too-large' })).toBe(true)
    expect(isInner({ type: 'bye' })).toBe(true)
    expect(isInner(undefined)).toBe(false)
    expect(isInner({ type: 'other' })).toBe(false)
  })
})

describe('splitWire and PartCollector', () => {
  it('sends a small message as one sealed message', () => {
    expect(splitWire({ iv: 'iv', data: 'abc' })).toEqual([
      { type: 'sealed', iv: 'iv', data: 'abc' },
    ])
  })

  it('splits a big sealed message into parts under 16 KB and collects them back', () => {
    const big = { iv: 'iv', data: 'a'.repeat(50_000) }
    const parts = splitWire(big)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((p) => JSON.stringify(p).length < 16_500)).toBe(true)
    expect(parts.every(isWire)).toBe(true)
    const c = new PartCollector(MAX_SEALED_CHARS)
    const got = parts.map((p) => c.add(p as never)).filter(Boolean)
    expect(got).toEqual([big])
  })

  it('takes a sealed message carrying a full 5 MB Yjs payload', () => {
    const b64 = (bytes: number) => 4 * Math.ceil(bytes / 3)
    // A sync2 with a 5 MB update: base64 inside the JSON, then sealed (+16 tag) and base64 again.
    const inner = JSON.stringify({ type: 'sync2', update: 'A'.repeat(b64(MAX_PAD_BYTES)) })
    const sealed = { iv: 'i'.repeat(16), data: 'a'.repeat(b64(inner.length + 16)) }
    const parts = splitWire(sealed)
    expect(parts.every(isWire)).toBe(true)
    const c = new PartCollector(MAX_SEALED_CHARS)
    const got = parts.map((p) => c.add(p as never))
    expect(got).not.toContain('too-large')
    expect(got[got.length - 1]).toEqual(sealed)
  })

  it('drops a collection that would exceed its limit', () => {
    const c = new PartCollector(20_000)
    const r = splitWire({ iv: 'i', data: 'a'.repeat(40_000) }).map((p) => c.add(p as never))
    expect(r).toContain('too-large')
  })

  it('drops a collection whose parts arrive out of order', () => {
    const c = new PartCollector(1000)
    expect(c.add(part('a', 0, 3))).toBeNull()
    expect(c.add(part('a', 2, 3))).toBeNull()
    // The collection is gone, so the next in-order part starts nothing valid.
    expect(c.add(part('a', 1, 3))).toBeNull()
    expect(c.add(part('a', 2, 3))).toBeNull()
  })

  it('ignores a first part that is not index 0', () => {
    const c = new PartCollector(1000)
    expect(c.add(part('a', 1, 2, 'x.y'))).toBeNull()
  })

  it('drops a collection whose part count changes', () => {
    const c = new PartCollector(1000)
    expect(c.add(part('a', 0, 2, 'iv.'))).toBeNull()
    expect(c.add(part('a', 1, 3, 'd'))).toBeNull()
    expect(c.add(part('a', 1, 2, 'd'))).toBeNull()
  })

  it('collects interleaved ids independently', () => {
    const c = new PartCollector(1000)
    expect(c.add(part('a', 0, 2, 'i1.'))).toBeNull()
    expect(c.add(part('b', 0, 2, 'i2.'))).toBeNull()
    expect(c.add(part('b', 1, 2, 'D2'))).toEqual({ iv: 'i2', data: 'D2' })
    expect(c.add(part('a', 1, 2, 'D1'))).toEqual({ iv: 'i1', data: 'D1' })
  })

  it('returns null for a reassembled message with no iv separator', () => {
    const c = new PartCollector(1000)
    expect(c.add(part('a', 0, 2, 'nodot'))).toBeNull()
    expect(c.add(part('a', 1, 2, 'x'))).toBeNull()
  })

  it('takes a smaller in-flight bound', () => {
    const c = new PartCollector(1000, 2)
    expect(c.add(part('a', 0, 2, 'i.'))).toBeNull()
    expect(c.add(part('b', 0, 2, 'i.'))).toBeNull()
    expect(c.add(part('c', 0, 2, 'i.'))).toBeNull()
    expect(c.add(part('c', 1, 2, 'd'))).toBeNull()
    expect(c.add(part('a', 1, 2, 'd'))).toEqual({ iv: 'i', data: 'd' })
  })

  it('bounds the number of in-flight collections', () => {
    const c = new PartCollector(1000)
    for (let k = 0; k < 8; k++) expect(c.add(part(`id${k}`, 0, 2, 'i.'))).toBeNull()
    // A ninth id is refused, but existing ones still finish.
    expect(c.add(part('extra', 0, 2, 'i.'))).toBeNull()
    expect(c.add(part('extra', 1, 2, 'd'))).toBeNull()
    expect(c.add(part('id0', 1, 2, 'd'))).toEqual({ iv: 'i', data: 'd' })
    // A slot is free again once one finishes.
    expect(c.add(part('late', 0, 2, 'i.'))).toBeNull()
    expect(c.add(part('late', 1, 2, 'd'))).toEqual({ iv: 'i', data: 'd' })
  })
})

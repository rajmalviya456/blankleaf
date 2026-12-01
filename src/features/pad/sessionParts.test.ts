import { describe, expect, it } from 'vitest'
import * as E from 'lib0/encoding'
import * as Y from 'yjs'
import { createPadDoc, encodedSize, loadPadDoc, padMeta, padText } from './doc'
import { MAX_PAD_BYTES } from './limits'
import { checkPadUpdate, createSizeGuard } from './sessionParts'

const base = () => createPadDoc({ content: 'hello', title: 'T', language: 'auto', mode: 'plain' })

/** The update `edit` makes to a copy of `doc`. */
function updateFrom(doc: Y.Doc, edit: (d: Y.Doc) => void): Uint8Array {
  const copy = loadPadDoc(Y.encodeStateAsUpdate(doc))
  const ups: Uint8Array[] = []
  copy.on('update', (u: Uint8Array) => ups.push(u))
  edit(copy)
  return Y.mergeUpdates(ups)
}

/** What `checkPadUpdate` says of `u` against `doc`, or 'rejected' when it throws. */
const verdict = (doc: Y.Doc, u: Uint8Array) => {
  try {
    return checkPadUpdate(doc, Y.decodeUpdate(u))
  } catch {
    return 'rejected'
  }
}

/** An update with one client's structs, written by `write`, and an optional delete set. */
function encode(client: number, clock: number, n: number, write: (e: E.Encoder) => void) {
  const e = E.createEncoder()
  E.writeVarUint(e, 1)
  E.writeVarUint(e, n)
  E.writeVarUint(e, client)
  E.writeVarUint(e, clock)
  write(e)
  E.writeVarUint(e, 0)
  return E.toUint8Array(e)
}

/** The id of the `i`-th character of the pad text. */
const charId = (doc: Y.Doc, i: number): Y.ID => {
  const first = padText(doc)._start
  if (!first) throw new Error('empty text')
  return Y.createID(first.id.client, first.id.clock + i)
}

describe('pad updates', () => {
  it('accepts plain text edits and string meta values', () => {
    const d = base()
    expect(verdict(new Y.Doc(), Y.encodeStateAsUpdate(d))).toBe('ok')
    expect(
      verdict(
        d,
        updateFrom(d, (c) => padText(c).insert(2, 'xyz')),
      ),
    ).toBe('ok')
    expect(
      verdict(
        d,
        updateFrom(d, (c) => padText(c).delete(0, 3)),
      ),
    ).toBe('ok')
    expect(
      verdict(
        d,
        updateFrom(d, (c) => padMeta(c).set('title', 'New')),
      ),
    ).toBe('ok')
    expect(
      verdict(
        d,
        updateFrom(d, (c) => padMeta(c).delete('title')),
      ),
    ).toBe('ok')
  })

  it('accepts a sync from three clients whose edits build on each other', () => {
    const src = base()
    for (let i = 0; i < 30; i++) {
      src.clientID = 1000 - (i % 3) * 100
      padText(src).insert((i * 7) % padText(src).length, `${i}`)
      if (i % 5 === 0) padMeta(src).set('title', `t${i}`)
      if (i % 4 === 0) padText(src).delete(1, 1)
    }
    expect(verdict(new Y.Doc(), Y.encodeStateAsUpdate(src))).toBe('ok')
    const half = base()
    expect(verdict(half, Y.encodeStateAsUpdate(src, Y.encodeStateVector(half)))).toBe('ok')
  })

  it('rejects nested types, formatting, embeds and non-string values', () => {
    const d = base()
    const bad: [string, (c: Y.Doc) => void][] = [
      ['a Y.Map in meta', (c) => c.getMap('meta').set('m', new Y.Map())],
      ['a Y.Text in meta', (c) => c.getMap('meta').set('t', new Y.Text('abc'))],
      ['formatted text', (c) => padText(c).insert(0, 'b', { bold: true })],
      ['formatting', (c) => padText(c).format(0, 2, { bold: true })],
      ['an embed', (c) => padText(c).insertEmbed(1, { img: 'x' })],
      ['a number in meta', (c) => c.getMap('meta').set('n', 5)],
      ['binary in meta', (c) => c.getMap('meta').set('b', new Uint8Array([1]))],
      ['a subdoc', (c) => c.getMap('meta').set('d', new Y.Doc())],
      ['another root', (c) => c.getText('other').insert(0, 'x')],
      ['an attribute on the text', (c) => padText(c).setAttribute('k', 'v')],
    ]
    for (const [what, edit] of bad) expect(verdict(d, updateFrom(d, edit)), what).toBe('rejected')
  })

  it('rejects a meta value placed in the text through its origins', () => {
    const d = createPadDoc({ content: 'hello world', title: 'T', language: 'auto', mode: 'plain' })
    const o = charId(d, 4)
    const r = charId(d, 5)
    const u = encode(9, 0, 1, (e) => {
      E.writeUint8(e, 0xc0 | 8) // origin | right origin | ContentAny
      E.writeVarUint(e, o.client)
      E.writeVarUint(e, o.clock)
      E.writeVarUint(e, r.client)
      E.writeVarUint(e, r.clock)
      E.writeVarUint(e, 3)
      for (const v of ['x', 'y', 'z']) E.writeAny(e, v)
    })
    expect(verdict(d, u)).toBe('rejected')
  })

  it('rejects text placed in meta through its origins', () => {
    const d = base()
    const title = [...padMeta(d)._map.values()][0].id
    const u = encode(10, 0, 1, (e) => {
      E.writeUint8(e, 0x80 | 4) // origin | ContentString
      E.writeVarUint(e, title.client)
      E.writeVarUint(e, title.clock)
      E.writeVarString(e, 'abc')
    })
    expect(verdict(d, u)).toBe('rejected')
  })

  it('leaves unapplied what builds on items, or deletes clocks, the doc has never seen', () => {
    const d = base()
    // After an item of client 2**31, which hasn't arrived.
    const after = encode(5, 0, 1, (e) => {
      E.writeUint8(e, 0x80 | 4)
      E.writeVarUint(e, 2 ** 31)
      E.writeVarUint(e, 0)
      E.writeVarString(e, 'c')
    })
    expect(verdict(d, after)).toBe('unresolved')
    // A delete for a client that never existed: 8 bytes.
    const e = E.createEncoder()
    for (const n of [0, 1, 424242, 1, 0, 1]) E.writeVarUint(e, n)
    expect(verdict(d, E.toUint8Array(e))).toBe('unresolved')
    // A gap in a client's clocks.
    const mine = updateFrom(d, (c) => padText(c).insert(0, 'ab'))
    const client = Y.decodeUpdate(mine).structs[0].id.client
    const gap = encode(client, 5, 1, (e) => {
      E.writeUint8(e, 4)
      E.writeVarUint(e, 1)
      E.writeVarString(e, 'content')
      E.writeVarString(e, 'z')
    })
    expect(verdict(d, gap)).toBe('unresolved')
  })

  it('leaves unapplied two items that each build on the other', () => {
    const d = new Y.Doc()
    const write = (e: E.Encoder, client: number, text: string) => {
      E.writeUint8(e, 0x80 | 4)
      E.writeVarUint(e, client)
      E.writeVarUint(e, 0)
      E.writeVarString(e, text)
    }
    const e = E.createEncoder()
    E.writeVarUint(e, 2)
    for (const [me, other] of [
      [7, 8],
      [8, 7],
    ]) {
      E.writeVarUint(e, 1)
      E.writeVarUint(e, me)
      E.writeVarUint(e, 0)
      write(e, other, 'q')
    }
    E.writeVarUint(e, 0)
    expect(verdict(d, E.toUint8Array(e))).toBe('unresolved')
  })
})

describe('size guard', () => {
  /** A doc `headroom` bytes under the cap, a guard measured on it, and what it said per update. */
  function nearCap(headroom: number) {
    const doc = createPadDoc({ content: '', title: '', language: 'auto', mode: 'plain' })
    padText(doc).insert(0, 'x'.repeat(MAX_PAD_BYTES - headroom - encodedSize(doc)))
    const guard = createSizeGuard(doc)
    guard.reset()
    const over: boolean[] = []
    doc.on('update', (u: Uint8Array) => over.push(guard.grew(u)))
    return { doc, guard, over }
  }

  it('looks again after a meta overwrite once over the cap', () => {
    const { doc, over } = nearCap(1000)
    padMeta(doc).set('title', 'z'.repeat(10_000))
    expect(over).toEqual([true])
    padMeta(doc).set('title', '')
    expect(over).toEqual([true, false])
  })

  it('refuses an every-other-character delete that grows the doc past the cap', () => {
    const { doc, guard } = nearCap(150_000)
    const n = padText(doc).length
    const u = updateFrom(doc, (c) =>
      c.transact(() => {
        for (let i = n - 1; i >= n - 20_000; i -= 2) padText(c).delete(i, 1)
      }),
    )
    expect(guard.fits(u, Y.decodeUpdate(u))).toBe(false)
  })
})

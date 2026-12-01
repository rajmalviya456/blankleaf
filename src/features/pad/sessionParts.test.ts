import { describe, expect, it } from 'vitest'
import * as E from 'lib0/encoding'
import * as Y from 'yjs'
import { createPadDoc, encodedSize, loadPadDoc, padMeta, padText } from './doc'
import { MAX_PAD_BYTES } from './limits'
import { checkPadSchema, createSizeGuard } from './sessionParts'

const base = () => createPadDoc({ content: 'hello', title: 'T', language: 'auto', mode: 'plain' })

/** The update `edit` makes to a copy of `doc`. */
function updateFrom(doc: Y.Doc, edit: (d: Y.Doc) => void): Uint8Array {
  const copy = loadPadDoc(Y.encodeStateAsUpdate(doc))
  const ups: Uint8Array[] = []
  copy.on('update', (u: Uint8Array) => ups.push(u))
  edit(copy)
  return Y.mergeUpdates(ups)
}

const schemaOk = (u: Uint8Array) => () => checkPadSchema(Y.decodeUpdate(u).structs)

describe('pad schema', () => {
  it('accepts plain text edits and string meta values', () => {
    const d = base()
    expect(schemaOk(Y.encodeStateAsUpdate(d))).not.toThrow()
    expect(schemaOk(updateFrom(d, (c) => padText(c).insert(2, 'xyz')))).not.toThrow()
    expect(schemaOk(updateFrom(d, (c) => padText(c).delete(0, 3)))).not.toThrow()
    expect(schemaOk(updateFrom(d, (c) => padMeta(c).set('title', 'New')))).not.toThrow()
    expect(schemaOk(updateFrom(d, (c) => padMeta(c).delete('title')))).not.toThrow()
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
    for (const [what, edit] of bad) {
      expect(schemaOk(updateFrom(d, edit)), what).toThrow()
    }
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

  it('refuses an update that completes pending structs which then split items', () => {
    const { doc, guard } = nearCap(300_000)
    const N = 20_000
    const X = 2 ** 31
    const pending = pendingItems(5, X, N)
    expect(guard.fits(pending)).toBe(true)
    Y.applyUpdate(doc, pending)
    expect(doc.store.pendingStructs).not.toBeNull()
    expect(encodedSize(doc)).toBeLessThanOrEqual(MAX_PAD_BYTES)
    // X's one deleted item covering every origin: tiny, but each pending item now splits it.
    const trigger = deletedRun(X, 2 * N)
    expect(trigger.byteLength).toBeLessThan(64)
    const copy = loadPadDoc(Y.encodeStateAsUpdate(doc))
    Y.applyUpdate(copy, trigger)
    expect(encodedSize(copy)).toBeGreaterThan(MAX_PAD_BYTES)
    expect(guard.fits(trigger)).toBe(false)
  })

  it('looks again after a meta overwrite once over the cap', () => {
    const { doc, over } = nearCap(1000)
    padMeta(doc).set('title', 'z'.repeat(10_000))
    expect(over).toEqual([true])
    padMeta(doc).set('title', '')
    expect(over).toEqual([true, false])
  })
})

/**
 * Client `client`'s `n` one-character items, the i-th placed after clock 2i of client `missing`,
 * which this doc has never seen: they all wait as pending structs.
 */
function pendingItems(client: number, missing: number, n: number) {
  const e = E.createEncoder()
  E.writeVarUint(e, 1) // clients
  E.writeVarUint(e, n) // structs
  E.writeVarUint(e, client)
  E.writeVarUint(e, 0) // first clock
  for (let i = 0; i < n; i++) {
    E.writeUint8(e, 0x80 | 4) // has origin | ContentString
    E.writeVarUint(e, missing)
    E.writeVarUint(e, 2 * i)
    E.writeVarString(e, 'c')
  }
  E.writeVarUint(e, 0) // empty delete set
  return E.toUint8Array(e)
}

/** Client `client`'s clocks 0..len as one deleted item in root `content`. */
function deletedRun(client: number, len: number) {
  const e = E.createEncoder()
  E.writeVarUint(e, 1)
  E.writeVarUint(e, 1)
  E.writeVarUint(e, client)
  E.writeVarUint(e, 0)
  E.writeUint8(e, 1) // no origins, parent by root name | ContentDeleted
  E.writeVarUint(e, 1)
  E.writeVarString(e, 'content')
  E.writeVarUint(e, len)
  // delete set: one client, one range covering it
  E.writeVarUint(e, 1)
  E.writeVarUint(e, client)
  E.writeVarUint(e, 1)
  E.writeVarUint(e, 0)
  E.writeVarUint(e, len)
  return E.toUint8Array(e)
}

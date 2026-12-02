import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import {
  MAX_PAD_BYTES,
  createPadDoc,
  encodedSize,
  loadPadDoc,
  padMeta,
  padText,
  snapshotOf,
  wouldExceed,
  type PadSnapshot,
} from './doc'

const S: PadSnapshot = { content: 'hello', title: 'Notes', language: 'markdown', mode: 'plain' }

describe('pad document', () => {
  it('round-trips a snapshot', () => {
    expect(snapshotOf(createPadDoc(S))).toEqual(S)
    expect(snapshotOf(loadPadDoc(Y.encodeStateAsUpdate(createPadDoc(S))))).toEqual(S)
  })

  it('exports the 5 MB cap', () => {
    expect(MAX_PAD_BYTES).toBe(5 * 1024 * 1024)
  })

  it('two docs exchanging updates converge on concurrent edits', () => {
    const a = createPadDoc(S)
    const b = loadPadDoc(Y.encodeStateAsUpdate(a))
    padText(a).insert(0, 'A')
    padText(b).insert(padText(b).length, 'B')
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    expect(snapshotOf(a)).toEqual(snapshotOf(b))
    expect(snapshotOf(a).content).toBe('A' + S.content + 'B')
  })

  it('snapshot falls back for unknown language and mode', () => {
    const d = createPadDoc(S)
    padMeta(d).set('language', 'klingon')
    padMeta(d).set('mode', 'weird')
    expect(snapshotOf(d)).toMatchObject({ language: 'auto', mode: 'plain' })
  })

  it('snapshot falls back when meta values are not strings', () => {
    const d = createPadDoc(S)
    const meta = d.getMap<unknown>('meta')
    meta.set('title', 5)
    meta.set('language', { x: 1 })
    meta.set('mode', ['markdown'])
    expect(snapshotOf(d)).toEqual({ ...S, title: '', language: 'auto', mode: 'plain' })
  })

  it('snapshot uses an empty title when missing', () => {
    const d = createPadDoc(S)
    padMeta(d).delete('title')
    expect(snapshotOf(d).title).toBe('')
  })

  it('flags an update that would push past 5 MB', () => {
    const a = createPadDoc({ ...S, content: 'x'.repeat(4.9 * 1024 * 1024) })
    const b = loadPadDoc(Y.encodeStateAsUpdate(a))
    padText(b).insert(0, 'y'.repeat(200 * 1024))
    const update = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a))
    const before = encodedSize(a)
    expect(wouldExceed(a, update)).toBe(true)
    expect(encodedSize(a)).toBe(before)
    expect(padText(a).length).toBe(Math.floor(4.9 * 1024 * 1024))
  })

  it('accepts a small update', () => {
    const a = createPadDoc(S)
    const b = loadPadDoc(Y.encodeStateAsUpdate(a))
    padText(b).insert(0, 'hi')
    expect(wouldExceed(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))).toBe(false)
  })
})

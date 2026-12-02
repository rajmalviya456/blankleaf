import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { openDb, type BlankleafDB, type PadRow } from '../../db/db'
import { __setPbkdf2Iterations } from '../share/crypto'
import { derivePadSecrets, open, seal, type CloseMsg } from './crypto'
import type { PadLinkParts } from './link'
import {
  clearPadJournal,
  deletePad,
  getPad,
  listPads,
  padForNote,
  putPad,
  readPadJournal,
  tombstoneExpired,
  updatePad,
  writePadJournal,
} from './padsRepo'

const DAY = 86_400_000
const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill)
const PARTS: PadLinkParts = {
  key: bytes(32, 1),
  exp: 0,
  hasPassword: true,
  ownerPub: bytes(32, 2),
}

beforeAll(() => __setPbkdf2Iterations(1000))

let db: BlankleafDB
beforeEach(() => {
  db = openDb(`pads-${Math.random()}`)
})
afterEach(async () => {
  db.close()
  await db.delete()
})

async function makeRow(patch: Partial<PadRow> = {}): Promise<PadRow> {
  const s = await derivePadSecrets(PARTS, 'correct horse')
  return {
    id: s.padId,
    noteId: 'n1',
    role: 'guest',
    state: 'live',
    key: PARTS.key,
    exp: PARTS.exp,
    hasPassword: true,
    ownerPub: PARTS.ownerPub,
    roomKey: s.roomKey,
    proofKey: s.proofKey,
    ydoc: bytes(4, 9),
    name: 'Ada',
    updatedAt: 1000,
    ...patch,
  }
}

describe('padsRepo', () => {
  it('stores a pad row with its CryptoKeys and reads it back', async () => {
    const row = await makeRow()
    await putPad(db, row)
    const back = await getPad(db, row.id)
    expect(back).toBeDefined()
    // fake-indexeddb returns arrays from another realm, so compare the numbers.
    expect([...back!.ydoc]).toEqual([...row.ydoc])
    expect([...back!.ownerPub]).toEqual([...row.ownerPub])
    // The stored keys still seal and open.
    const secrets = await derivePadSecrets(PARTS, 'correct horse')
    const stored = { ...secrets, roomKey: back!.roomKey, proofKey: back!.proofKey }
    const sealed = await seal(stored, new TextEncoder().encode('hi'))
    expect(new TextDecoder().decode(await open(secrets, sealed))).toBe('hi')
    expect(new TextDecoder().decode(await open(stored, await seal(secrets, bytes(2, 104))))).toBe(
      'hh',
    )
  })

  it('finds the pad of a note and lists by state', async () => {
    const a = await makeRow({ id: 'a', noteId: 'n1', state: 'live' })
    const b = await makeRow({ id: 'b', noteId: 'n2', state: 'closed' })
    const c = await makeRow({ id: 'c', noteId: 'n3', state: 'left' })
    for (const r of [a, b, c]) await putPad(db, r)
    expect((await padForNote(db, 'n2'))?.id).toBe('b')
    expect(await padForNote(db, 'nope')).toBeUndefined()
    expect((await listPads(db)).map((r) => r.id).sort()).toEqual(['a', 'b', 'c'])
    expect((await listPads(db, ['live', 'closed'])).map((r) => r.id).sort()).toEqual(['a', 'b'])
    expect(await listPads(db, [])).toEqual([])
  })

  it('updates and deletes a row', async () => {
    const r = await makeRow({ id: 'a' })
    await putPad(db, r)
    await updatePad(db, 'a', { state: 'left', updatedAt: 5 })
    expect(await getPad(db, 'a')).toMatchObject({ state: 'left', updatedAt: 5, name: 'Ada' })
    await deletePad(db, 'a')
    expect(await getPad(db, 'a')).toBeUndefined()
  })

  it('deleting a row drops its page-hide journal too', async () => {
    await putPad(db, await makeRow({ id: 'a' }))
    writePadJournal('a', new Uint8Array([1, 2, 3]))
    writePadJournal('b', new Uint8Array([4]))
    expect(readPadJournal('a')).toEqual(new Uint8Array([1, 2, 3]))
    await deletePad(db, 'a')
    expect(readPadJournal('a')).toBeNull()
    expect(readPadJournal('b')).toEqual(new Uint8Array([4]))
    clearPadJournal('b')
  })

  it('tombstones end 30 days after close, or at expiry if sooner', async () => {
    const row = await makeRow()
    const c: CloseMsg = { type: 'closed', padId: row.id, at: 0, sig: 's' }
    expect(tombstoneExpired({ ...row, close: c, closedAt: 0, exp: 0 }, 30 * DAY - 1)).toBe(false)
    expect(tombstoneExpired({ ...row, close: c, closedAt: 0, exp: 0 }, 30 * DAY)).toBe(true)
    expect(tombstoneExpired({ ...row, close: c, closedAt: 0, exp: 10 }, 10_000)).toBe(true)
    expect(tombstoneExpired({ ...row, close: c, closedAt: 0, exp: 10 }, 9_999)).toBe(false)
    // Not closed: never a tombstone.
    expect(tombstoneExpired({ ...row, exp: 10 }, 99 * DAY)).toBe(false)
  })
})

describe('schema upgrade to v4', () => {
  it('a v3 database upgrades to v4 with notes untouched', async () => {
    const name = `upgrade4-${Math.random()}`
    const { default: Dexie } = await import('dexie')
    const v3 = new Dexie(name)
    v3.version(1).stores({
      notes: '&id, updatedAt, deletedAt, pinned',
      kv: '&key',
      tombstones: '&id',
    })
    v3.version(2).stores({ shares: '&id, expiresAt, noteId' })
    v3.version(3).stores({ versions: '++id, noteId, [noteId+at]' })
    const n = { ...newNoteDraft(1000, DEFAULT_SETTINGS), content: 'from v3' }
    await v3.table('notes').put(n)
    v3.close()
    const v4 = openDb(name)
    expect((await v4.notes.toArray()).map((x) => x.content)).toEqual(['from v3'])
    expect(await v4.pads.count()).toBe(0)
    v4.close()
    await v4.delete()
  })
})

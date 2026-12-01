import type { BlankleafDB, PadRow } from '../../db/db'

export type { PadRow }

const DAY_MS = 86_400_000
/** How long a browser holding a valid close keeps answering with it. */
export const TOMBSTONE_MS = 30 * DAY_MS

export async function putPad(db: BlankleafDB, row: PadRow): Promise<void> {
  await db.pads.put(row)
}

export function getPad(db: BlankleafDB, id: string): Promise<PadRow | undefined> {
  return db.pads.get(id)
}

/**
 * Read, then put back whole: Dexie's `update` deep-copies the row, and its copy turns typed arrays
 * from another realm (as structured clone can give) into plain objects.
 */
export async function updatePad(
  db: BlankleafDB,
  id: string,
  patch: Partial<PadRow>,
): Promise<void> {
  await db.transaction('rw', db.pads, async () => {
    const cur = await db.pads.get(id)
    if (cur) await db.pads.put({ ...cur, ...patch })
  })
}

/** Every pad, or only those in the given states. */
export function listPads(db: BlankleafDB, states?: PadRow['state'][]): Promise<PadRow[]> {
  if (!states) return db.pads.toArray()
  return db.pads.where('state').anyOf(states).toArray()
}

export function padForNote(db: BlankleafDB, noteId: string): Promise<PadRow | undefined> {
  return db.pads.where('noteId').equals(noteId).first()
}

export async function deletePad(db: BlankleafDB, id: string): Promise<void> {
  await db.pads.delete(id)
}

/** A Yjs update with nothing in it: what `Y.encodeStateAsUpdate(new Y.Doc())` gives. */
export const EMPTY_PAD_DOC: Uint8Array = new Uint8Array([0, 0])

/**
 * An ended pad whose note was deleted for good: its stored doc (the note's text) goes. The rest
 * stays, so its close is still answered with until the tombstone expires. A live pad is left as
 * it is.
 */
export async function dropEndedPadDoc(db: BlankleafDB, id: string): Promise<void> {
  await db.transaction('rw', db.pads, async () => {
    const row = await db.pads.get(id)
    if (row && row.state !== 'live') await db.pads.put({ ...row, ydoc: EMPTY_PAD_DOC })
  })
}

/** True once a closed pad's close needn't be answered any more: 30 days on, or at expiry if sooner. */
export function tombstoneExpired(row: PadRow, now: number): boolean {
  if (!row.close) return false
  const end = Math.min((row.closedAt ?? 0) + TOMBSTONE_MS, row.exp ? row.exp * 1000 : Infinity)
  return now >= end
}

/**
 * Version history: earlier states of each note, so overwritten text can be brought back.
 * A version is saved with a note's first save, then at most every 5 minutes while its text
 * keeps changing, and whenever most of the text is replaced at once; the newest 50 per note are
 * kept. Versions live only in this browser and are deleted with their note.
 */
import Dexie from 'dexie'
import type { BlankleafDB, VersionRow } from './db'

export const SNAPSHOT_EVERY_MS = 5 * 60_000
export const VERSIONS_KEPT = 50

const ofNote = (db: BlankleafDB, noteId: string) =>
  db.versions.where('[noteId+at]').between([noteId, Dexie.minKey], [noteId, Dexie.maxKey])

/** Newest first. */
export async function listVersions(db: BlankleafDB, noteId: string): Promise<VersionRow[]> {
  return (await ofNote(db, noteId).toArray()).reverse()
}

/** Drop the oldest versions over the limit, but never the ones in `keep`. */
async function prune(db: BlankleafDB, noteId: string, keep: number[] = []): Promise<void> {
  const ids = await ofNote(db, noteId).primaryKeys()
  const extra = ids.length - VERSIONS_KEPT
  if (extra > 0)
    await db.versions.bulkDelete(ids.filter((id) => !keep.includes(id)).slice(0, extra))
}

/** Losing fewer letters than this isn't worth a version between the 5-minute ones. */
const FEW_LETTERS = 10

/**
 * Whether `after` takes most of `before` away at once (select all and paste, a big cut): more
 * than half of its letters, and more than a word or two. Spaces don't count.
 */
function replacesMost(before: string, after: string): boolean {
  // What's the same at the start and the end wasn't replaced.
  const short = Math.min(before.length, after.length)
  let start = 0
  while (start < short && before[start] === after[start]) start++
  let end = 0
  while (end < short - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++
  const changed = before.slice(start, before.length - end)
  if (changed.length < FEW_LETTERS) return false
  const letters = (text: string) => text.replace(/\s+/g, '').length
  const half = letters(before) / 2
  if (letters(changed) <= half) return false
  // Nor were words that are still there: typing on every line at once replaces nothing.
  const left = new Map<string, number>()
  for (const w of after.slice(start, after.length - end).match(/\S+/g) ?? [])
    left.set(w, (left.get(w) ?? 0) + 1)
  let gone = 0
  for (const w of changed.match(/\S+/g) ?? []) {
    const n = left.get(w) ?? 0
    if (n) left.set(w, n - 1)
    else gone += w.length
  }
  return gone >= FEW_LETTERS && gone > half
}

/**
 * Save `content` as a version if one is due (or always, with `force`). Call inside a
 * transaction that includes `db.versions`, or on its own.
 *
 * `replaced` is the text this save overwrites. When a version is due it is kept first, so the
 * last words written before a pause are never lost between the 5-minute versions. It's kept
 * straight away, due or not, when this save takes most of it away.
 *
 * `keep` is a version that stays however many there are: the one a restore brings back. What
 * this save adds stays too; the oldest of the rest make room.
 */
export async function saveVersion(
  db: BlankleafDB,
  noteId: string,
  content: string,
  at: number,
  {
    force = false,
    replaced,
    keep,
  }: { force?: boolean; replaced?: { content: string; at: number }; keep?: number } = {},
): Promise<void> {
  const last = await ofNote(db, noteId).last()
  const due = force || !last || at - last.at >= SNAPSHOT_EVERY_MS
  const added: number[] = []
  if (
    last &&
    replaced?.content &&
    replaced.content !== last.content &&
    replaced.content !== content &&
    replaced.at > last.at &&
    replaced.at < at &&
    (due || replacesMost(replaced.content, content))
  )
    added.push(await db.versions.add({ noteId, at: replaced.at, content: replaced.content }))
  if (due && content && content !== last?.content)
    added.push(await db.versions.add({ noteId, at, content }))
  if (added.length) await prune(db, noteId, keep === undefined ? added : [...added, keep])
}

export async function deleteVersions(db: BlankleafDB, noteIds: string[]): Promise<void> {
  if (noteIds.length) await db.versions.where('noteId').anyOf(noteIds).delete()
}

/** Add versions from a backup, skipping ones already here and keeping the newest per note. */
export function importVersions(
  db: BlankleafDB,
  rows: { noteId: string; at: number; content: string }[],
): Promise<void> {
  return db.transaction('rw', db.versions, async () => {
    for (const noteId of new Set(rows.map((r) => r.noteId))) {
      const here = await ofNote(db, noteId).toArray()
      const seen = new Set(here.map((v) => `${v.at}:${v.content}`))
      const fresh = rows.filter((r) => r.noteId === noteId && !seen.has(`${r.at}:${r.content}`))
      await db.versions.bulkAdd(fresh.map(({ noteId, at, content }) => ({ noteId, at, content })))
      await prune(db, noteId)
    }
  })
}

/**
 * Keep text an import replaced, unless a version already holds it. It's never the one dropped
 * to stay within the limit, even when it's older than every other version.
 */
export function keepVersion(
  db: BlankleafDB,
  noteId: string,
  content: string,
  at: number,
): Promise<void> {
  return db.transaction('rw', db.versions, async () => {
    const same = ofNote(db, noteId).filter((v) => v.content === content)
    if (!content || (await same.count())) return
    await prune(db, noteId, [await db.versions.add({ noteId, at, content })])
  })
}

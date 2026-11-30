import { DEFAULT_SETTINGS, newNoteDraft } from '../domain/defaults'
import type { LockedContent, Note } from '../domain/types'
import { openDb, type BlankleafDB } from './db'
import { hardDeleteNote, purgeExpiredTrash, purgeNote, saveNote } from './notesRepo'
import { listVersions, saveVersion, SNAPSHOT_EVERY_MS, VERSIONS_KEPT } from './versionsRepo'

const MIN = 60_000
let db: BlankleafDB
beforeEach(() => {
  db = openDb(`versions-${Math.random()}`)
})
afterEach(async () => {
  db.close()
  await db.delete()
})

const note = (patch: Partial<Note> = {}): Note => ({
  ...newNoteDraft(1000, DEFAULT_SETTINGS),
  content: 'v1',
  updatedAt: 1000,
  ...patch,
})

/** Save successive contents of one note at the given times. */
async function edits(n: Note, steps: [content: string, at: number][]) {
  let rev = 0
  for (const [content, at] of steps) {
    const r = await saveNote(db, { ...n, content, updatedAt: at }, rev)
    if (!r.ok) throw new Error('conflict')
    rev = r.rev
  }
}

describe('version snapshots', () => {
  it('keeps a first version, then at most one every 5 minutes while the text changes', async () => {
    expect(SNAPSHOT_EVERY_MS).toBe(5 * MIN)
    const n = note()
    await edits(n, [
      ['v1', 0],
      ['v2', 1 * MIN], // too soon
      ['v3', 5 * MIN], // due
      ['v3', 11 * MIN], // unchanged: no new version
      ['v4', 12 * MIN], // due (5+ min since the last version)
    ])
    const v = await listVersions(db, n.id)
    // At 5 min, the text being replaced (v2) is kept too, so nothing written is lost.
    expect(v.map((x) => x.content)).toEqual(['v4', 'v3', 'v2', 'v1']) // newest first
    expect(v.map((x) => x.at)).toEqual([12 * MIN, 5 * MIN, 1 * MIN, 0])
  })

  it('keeps the text from before a pause when it is later replaced', async () => {
    const n = note()
    await edits(n, [
      ['H', 0],
      ['Hello, a long draft', 3 * MIN], // too soon for a version of its own
      ['PASTED OVER', 60 * MIN], // replaces the draft after a long pause
    ])
    const v = await listVersions(db, n.id)
    expect(v.map((x) => x.content)).toEqual(['PASTED OVER', 'Hello, a long draft', 'H'])
    expect(v.map((x) => x.at)).toEqual([60 * MIN, 3 * MIN, 0])
  })

  it('keeps the text from before most of it is replaced at once, even between versions', async () => {
    const n = note()
    await edits(n, [
      ['H', 0],
      ['Hello, a long draft', 2 * MIN], // too soon for a version of its own
      ['PASTED OVER', 4 * MIN], // select all and paste: still too soon, but the draft goes
      ['PASTED OVER!', 10 * MIN],
    ])
    const v = await listVersions(db, n.id)
    expect(v.map((x) => x.content)).toEqual([
      'PASTED OVER!',
      'PASTED OVER',
      'Hello, a long draft',
      'H',
    ])
    expect(v.map((x) => x.at)).toEqual([10 * MIN, 4 * MIN, 2 * MIN, 0])
  })

  it('keeps the text from before it is all deleted', async () => {
    const n = note()
    await edits(n, [
      ['H', 0],
      ['Hello, a long draft', 2 * MIN],
      ['', 3 * MIN], // select all and delete
      ['Something else', 10 * MIN],
    ])
    expect((await listVersions(db, n.id)).map((x) => x.content)).toEqual([
      'Something else',
      'Hello, a long draft',
      'H',
    ])
  })

  it('still waits 5 minutes through ordinary typing and small fixes', async () => {
    const n = note()
    await edits(n, [
      ['Milk', 0],
      ['Milk, eggs', 0.5 * MIN],
      ['Milk', 1 * MIN], // more than half deleted, but only a word
      ['Milk\neggs\nbread\nbutter', 2 * MIN],
      ['Milk\neggs\nbutter', 3 * MIN], // a line deleted
      ['Milk\neggs\nsalted butter', 3.5 * MIN],
      ['- Milk\n- eggs\n- salted butter', 4 * MIN], // typed on every line at once
    ])
    expect((await listVersions(db, n.id)).map((x) => x.content)).toEqual(['Milk'])
  })

  it('dates a version by when its text was written, not by a later pin', async () => {
    const n = note()
    const HOUR = 60 * MIN
    const morning = 10 * HOUR + 3 * MIN
    const afternoon = 14 * HOUR + 10 * MIN
    let rev = 0
    for (const patch of [
      { content: 'first words', editedAt: 10 * HOUR, updatedAt: 10 * HOUR },
      { content: 'written in the morning', editedAt: morning, updatedAt: morning },
      // A pin (or a tag, Trash, a new format) moves only `updatedAt`.
      { content: 'written in the morning', editedAt: morning, updatedAt: 14 * HOUR, pinned: true },
      { content: 'written after lunch', editedAt: afternoon, updatedAt: afternoon, pinned: true },
    ]) {
      const r = await saveNote(db, { ...n, ...patch }, rev)
      if (!r.ok) throw new Error('conflict')
      rev = r.rev
    }
    const v = await listVersions(db, n.id)
    expect(v.find((x) => x.content === 'written in the morning')?.at).toBe(morning)
    expect(v.map((x) => x.at)).toEqual([afternoon, morning, 10 * HOUR])
  })

  it('never keeps the text a lock replaces', async () => {
    const n = note()
    const locked: LockedContent = {
      v: 1,
      salt: 's',
      iv: 'i',
      data: 'd',
      iterations: 1,
      origin: n.id,
    }
    let rev = 0
    for (const patch of [
      { content: 'v1', updatedAt: 0 },
      { content: 'secret plans for the weekend', updatedAt: MIN },
      { content: '', locked, updatedAt: 2 * MIN },
    ]) {
      const r = await saveNote(db, { ...n, ...patch }, rev)
      if (!r.ok) throw new Error('conflict')
      rev = r.rev
    }
    expect((await listVersions(db, n.id)).map((x) => x.content)).toEqual(['v1'])
  })

  it('skips empty notes', async () => {
    const n = note({ content: '' })
    await edits(n, [['', 0]])
    expect(await listVersions(db, n.id)).toEqual([])
  })

  it(`keeps only the newest ${VERSIONS_KEPT} versions per note`, async () => {
    const n = note()
    await edits(
      n,
      Array.from({ length: VERSIONS_KEPT + 5 }, (_, i) => [`v${i}`, i * SNAPSHOT_EVERY_MS]),
    )
    const v = await listVersions(db, n.id)
    expect(v).toHaveLength(VERSIONS_KEPT)
    expect(v[0].content).toBe(`v${VERSIONS_KEPT + 4}`)
  })

  it('a forced version is saved even if one was just made', async () => {
    const n = note()
    await edits(n, [['v1', 0]])
    await saveVersion(db, n.id, 'v1 edited', 1000, { force: true })
    expect((await listVersions(db, n.id)).map((x) => x.content)).toEqual(['v1 edited', 'v1'])
  })

  it('deleting a note for good deletes its versions', async () => {
    const a = note()
    const b = note()
    const c = note({ deletedAt: 0 })
    await edits(a, [['a', 0]])
    await edits(b, [['b', 0]])
    await edits(c, [['c', 0]])
    await hardDeleteNote(db, a.id)
    await purgeNote(db, b.id, 1)
    await purgeExpiredTrash(db, 400 * 86_400_000)
    expect(await db.versions.count()).toBe(0)
  })
})

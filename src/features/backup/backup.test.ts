import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { backupFileName, buildBackup, parseBackup, planImport } from './backup'

/** When the backups here were made: their notes are a little older. */
const MADE = Date.UTC(2026, 10, 1)
let n = 0
const note = (patch: Partial<Note> = {}): Note => ({
  ...newNoteDraft(MADE - 60_000 + n++, DEFAULT_SETTINGS),
  content: 'x',
  ...patch,
})

describe('backup round-trip', () => {
  it('buildBackup → JSON → parseBackup round-trips equal', () => {
    const notes = [note({ title: 'A', language: 'python' }), note({ deletedAt: MADE - 5 })]
    const b = buildBackup(notes, DEFAULT_SETTINGS, MADE)
    expect(b).toMatchObject({ app: 'blankleaf', schemaVersion: 1, exportedAt: MADE })
    expect(parseBackup(JSON.stringify(b))).toEqual(b)
  })

  it('drops the live-pad link on import, so an imported copy is a plain note', () => {
    const pad = { id: 'bpad-abc', role: 'owner' as const, state: 'live' as const }
    const b = buildBackup([note({ pad })], DEFAULT_SETTINGS, MADE)
    const back = parseBackup(JSON.stringify(b)).notes
    expect(back).toHaveLength(1)
    expect(back[0]).not.toHaveProperty('pad')
  })

  it('keeps when each note was last edited, and drops a damaged time', () => {
    const notes = [note({ editedAt: MADE - 1500, updatedAt: MADE - 1000 }), note()]
    const back = parseBackup(JSON.stringify(buildBackup(notes, DEFAULT_SETTINGS, MADE))).notes
    expect(back.map((n) => n.editedAt)).toEqual([MADE - 1500, undefined])
    const damaged = JSON.stringify({
      app: 'blankleaf',
      schemaVersion: 1,
      notes: [{ id: 'a', content: 'x', editedAt: 'yesterday' }],
    })
    expect(parseBackup(damaged).notes[0]).not.toHaveProperty('editedAt')
  })

  it('keeps whether each title was typed or made from the text, and drops a damaged one', () => {
    const notes = [
      note({ title: 'Typed', titleFromText: false }),
      note({ title: 'first line (copy)', titleFromText: true }),
      note({ title: 'From before it was kept' }),
    ]
    const back = parseBackup(JSON.stringify(buildBackup(notes, DEFAULT_SETTINGS, MADE))).notes
    expect(back.map((n) => n.titleFromText)).toEqual([false, true, undefined])
    const damaged = JSON.stringify({
      app: 'blankleaf',
      schemaVersion: 1,
      notes: [{ id: 'a', content: 'x', title: 'T', titleFromText: 'yes' }],
    })
    expect(parseBackup(damaged).notes[0]).not.toHaveProperty('titleFromText')
  })

  it('names the file by local date', () => {
    expect(backupFileName(new Date(2026, 10, 16, 23, 30).getTime())).toBe(
      'blankleaf-backup-2026-11-16.json',
    )
  })
})

describe('parseBackup', () => {
  it('parseBackup rejects foreign json', () => {
    expect(() => parseBackup('abc')).toThrow(expect.objectContaining({ kind: 'not-json' }))
    expect(() => parseBackup('{"foo":1}')).toThrow(
      expect.objectContaining({ kind: 'not-blankleaf' }),
    )
    expect(() => parseBackup('{"app":"blankleaf","schemaVersion":1,"notes":"nope"}')).toThrow(
      expect.objectContaining({ kind: 'bad-schema' }),
    )
  })

  it('rejects backups from a newer app version', () => {
    expect(() => parseBackup('{"app":"blankleaf","schemaVersion":99,"notes":[]}')).toThrow(
      expect.objectContaining({ kind: 'too-new' }),
    )
  })

  it('cleans up untrusted note fields', () => {
    const raw = {
      app: 'blankleaf',
      schemaVersion: 1,
      exportedAt: MADE,
      settings: { tabSize: 4, accent: 'red;}' },
      notes: [
        {
          id: 'a',
          content: 'hi',
          title: 5,
          mode: 'evil',
          language: 'cobol',
          pinned: 'yes',
          createdAt: MADE - 2,
          updatedAt: MADE - 1,
          deletedAt: null,
          rev: 3,
          extra: 1,
        },
        { id: 7, content: 'bad id' },
        { id: 'b', content: null },
      ],
    }
    const b = parseBackup(JSON.stringify(raw))
    expect(b.notes).toHaveLength(1)
    expect(b.notes[0]).toEqual({
      id: 'a',
      title: null,
      content: 'hi',
      mode: 'plain',
      language: 'auto',
      wrap: true,
      pinned: false,
      createdAt: MADE - 2,
      updatedAt: MADE - 1,
      deletedAt: null,
      rev: 0,
    })
    expect(b.settings.tabSize).toBe(4)
  })
})

describe('parseBackup: times that can’t be right (a damaged or hand-edited file)', () => {
  const HOUR = 60 * 60 * 1000
  const DAY = 24 * HOUR
  /** Opened here a month after it was made. */
  const NOW = MADE + 30 * DAY
  /** A backup made at MADE with one note, as text: 1e999 can't be written any other way. */
  const file = (fields: string, rest = '') =>
    `{"app":"blankleaf","schemaVersion":1,"exportedAt":${MADE},"notes":[{"id":"a","content":"x","createdAt":${MADE - DAY},${fields}}]${rest}}`

  it('a time far ahead can’t make the backup copy win over an edit made here since', () => {
    const text = file('"updatedAt":17000000000000000')
    expect(parseBackup(text).notes[0].updatedAt).toBeLessThanOrEqual(Date.now())
    const [copy] = parseBackup(text, NOW).notes
    // Imported, then edited here: importing the same backup again days later keeps the edit.
    const here = { ...copy, content: 'edited here', updatedAt: NOW }
    const again = planImport({ a: here }, new Set(), parseBackup(text, NOW + 3 * DAY))
    expect(again.update).toEqual([])
    expect(again.olderSkipped).toBe(1)
  })

  it('nor can a time before 2000, or one no date can have', () => {
    const versions = `,"versions":[{"noteId":"a","at":17000000000000000,"content":"v"}]`
    const b = parseBackup(
      file('"updatedAt":-1e16,"editedAt":1e999,"deletedAt":1e999', versions),
      NOW,
    )
    const [n] = b.notes
    // Older than anything here, so it never replaces a note.
    expect(n.updatedAt).toBe(Date.UTC(2000, 0, 1))
    expect(n).not.toHaveProperty('editedAt')
    // Still in Trash, as in the backup, but not deleted at a time that never comes.
    expect(n.deletedAt).not.toBe(Infinity)
    expect(n.deletedAt).toBeLessThanOrEqual(NOW)
    expect(b.versions?.map((v) => v.at)).toEqual([MADE])
  })

  it('a backup made up to a day ahead is another device’s clock; any later, it counts as now', () => {
    const made = (at: number) =>
      parseBackup(
        JSON.stringify({
          app: 'blankleaf',
          schemaVersion: 1,
          exportedAt: at,
          notes: [{ id: 'a', content: 'x', createdAt: at, updatedAt: at }],
        }),
        NOW,
      )
    expect(made(NOW + 2 * HOUR).notes[0].updatedAt).toBe(NOW + 2 * HOUR)
    expect(made(NOW + 2 * DAY).exportedAt).toBe(NOW)
    expect(made(NOW + 2 * DAY).notes[0].updatedAt).toBe(NOW)
  })
})

describe('parseBackup: note fonts', () => {
  const file = (font: unknown) =>
    JSON.stringify({
      app: 'blankleaf',
      schemaVersion: 1,
      notes: [{ id: 'a', content: 'x', font }],
    })

  it('keeps a known font and drops anything else', () => {
    expect(parseBackup(file('rounded')).notes[0].font).toBe('rounded')
    expect(parseBackup(file('wingdings')).notes[0]).not.toHaveProperty('font')
  })
})

describe('planImport', () => {
  it('newer updatedAt → update, older → olderSkipped, equal → unchanged, unknown id → add', () => {
    const base = note({ updatedAt: 100 })
    const older = note({ updatedAt: 100 })
    const same = note({ updatedAt: 100 })
    const existing = { [base.id]: base, [older.id]: older, [same.id]: same }
    const fresh = note()
    const backup = buildBackup(
      [{ ...base, content: 'new', updatedAt: 200 }, { ...older, updatedAt: 50 }, same, fresh],
      DEFAULT_SETTINGS,
      1,
    )
    const plan = planImport(existing, new Set(), backup)
    expect(plan.update.map((x) => x.id)).toEqual([base.id])
    expect(plan.olderSkipped).toBe(1)
    expect(plan.unchanged).toBe(1)
    expect(plan.add.map((x) => x.id)).toEqual([fresh.id])
    expect(plan.deletedRestorable).toEqual([])
  })

  it('planImport: tombstoned ids go to deletedRestorable, not add', () => {
    const gone = note()
    const plan = planImport({}, new Set([gone.id]), buildBackup([gone], DEFAULT_SETTINGS, 1))
    expect(plan.add).toEqual([])
    expect(plan.deletedRestorable.map((x) => x.id)).toEqual([gone.id])
  })

  it('notes in Trash in the backup go to Trash here, unless they’re there already', () => {
    const live = note({ updatedAt: 100 })
    const binned = note({ updatedAt: 100, deletedAt: 90 })
    const fresh = note({ deletedAt: 5 })
    const backup = buildBackup(
      [
        { ...live, updatedAt: 200, deletedAt: 200 },
        { ...binned, updatedAt: 200, deletedAt: 200 },
        fresh,
      ],
      DEFAULT_SETTINGS,
      1,
    )
    const plan = planImport({ [live.id]: live, [binned.id]: binned }, new Set(), backup)
    expect(plan.toTrash).toEqual([live.id, fresh.id])
  })
})

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { fillDisk } from '../../../tests/fullDisk'
import { openDb } from '../../db/db'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { __setLockIterations, LOCK_ITERATIONS, newLockKey, seal } from '../lock/lockCrypto'
import { applyImport, exportAll, importFileList } from './actions'
import { backupText, buildBackup, parseBackup, planImport } from './backup'

const messages = () => toastStore.getState().toasts.map((t) => t.msg)

beforeEach(() => toastStore.getState().clear())
afterEach(() => vi.restoreAllMocks())

describe('exporting a backup', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x') as typeof URL.createObjectURL
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('says how many notes it saved, in words, with the ones in Trash on their own', async () => {
    const s = initStore(createAppStore()).getState
    s().newNote({ content: 'the one note' })
    await exportAll(Date.now(), 'plain')
    expect(messages()).toEqual(['Backup saved (1 note). Keep it somewhere safe.'])

    s().trashNote(s().newNote({ content: 'thrown away' }))
    s().newNote({ content: 'another' })
    await exportAll(Date.now(), 'plain')
    expect(messages().at(-1)).toBe(
      'Backup saved (2 notes, plus 1 in Trash). Keep it somewhere safe.',
    )
  })

  it('says it saved the file even when browser storage is too full to note when', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = openDb(`export-${Math.random()}`)
    registerStorage(db, null)
    onTestFinished(async () => {
      registerStorage(null, null)
      db.close()
      await db.delete()
    })
    initStore(createAppStore()).getState().newNote({ content: 'the one note' })
    fillDisk()
    await exportAll(Date.now(), 'plain')
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled()
    expect(messages()).toEqual(['Backup saved (1 note). Keep it somewhere safe.'])
  })
})

/** A folder dropped along with files, or a file moved since it was chosen: reading it fails. */
function unreadable(name: string): File {
  const file = new File([''], name)
  const fail = () => Promise.reject(new DOMException('not there', 'NotFoundError'))
  return Object.assign(file, { text: fail, arrayBuffer: fail, slice: () => file })
}

describe('importing files', () => {
  it('skips a file that can’t be read, opens the others, and says which and why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = initStore(createAppStore()).getState
    await importFileList([
      new File(['first'], 'one.txt'),
      unreadable('Holiday photos'),
      new File(['second'], 'two.txt'),
    ])
    const notes = Object.values(s().notes)
    expect(notes.map((n) => [n.title, n.content])).toEqual([
      ['one', 'first'],
      ['two', 'second'],
    ])
    expect(messages().filter((m) => m.includes('Holiday photos'))).toEqual([
      'Skipped Holiday photos — couldn’t be read (a folder, or a file that was moved or deleted).',
    ])
  })

  it('says why each file was left out: too big for its kind (backups may be bigger), or not text', async () => {
    const MB = 1024 * 1024
    /** A file said to be this big: its size is all that's read before it's left out. */
    const sized = (name: string, text: string, bytes: number) =>
      Object.defineProperty(new File([text], name), 'size', { value: bytes })
    initStore(createAppStore())
    await importFileList([sized('server.log', 'GET / 200', 60 * MB)])
    expect(messages()).toEqual(['Skipped server.log — larger than 50 MB.'])

    toastStore.getState().clear()
    await importFileList([
      sized('server.log', 'GET / 200', 60 * MB),
      sized('blankleaf-backup.json', '{"app":"blankleaf","schemaVersion":1,"notes":[]}', 600 * MB),
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d])], 'photo.png'),
      sized('old.log', 'GET / 404', 51 * MB),
    ])
    // One sentence for the files left out for the same reason.
    expect(messages()).toEqual([
      'Skipped server.log, old.log — larger than 50 MB; blankleaf-backup.json — larger than 500 MB; photo.png — not a text file.',
    ])
  })
})

describe('restoring a backup’s settings', () => {
  /** Settings from another browser, two of them out of range (a damaged or hand-edited file). */
  const theirs = {
    theme: 'dark',
    editorFont: 'serif',
    editorFontSize: 18,
    notesSort: 'title',
    backupReminderDays: 30,
    uiFontSize: 1000,
    lineHeight: 'tall',
  }
  const plan = () =>
    planImport(
      {},
      new Set(),
      parseBackup(
        JSON.stringify({ app: 'blankleaf', schemaVersion: 1, notes: [], settings: theirs }),
      ),
    )

  it('brings them back when asked: the ones that could be right', async () => {
    const s = initStore(createAppStore()).getState
    await applyImport(plan(), false, true)
    expect(s().settings).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'dark',
      editorFont: 'serif',
      editorFontSize: 18,
      notesSort: 'title',
      backupReminderDays: 30,
    })
  })

  it('leaves the settings here as they are otherwise', async () => {
    const s = initStore(createAppStore()).getState
    s().updateSettings({ theme: 'light', editorFontSize: 20 })
    const before = s().settings
    await applyImport(plan(), false)
    expect(s().settings).toEqual(before)
  })
})

describe('the words added to the spelling dictionary', () => {
  const KEY = 'blankleaf:dictionary'
  afterEach(() => localStorage.removeItem(KEY))

  it('go into a backup, and come back with it, added to the words already here', async () => {
    initStore(createAppStore())
    localStorage.setItem(KEY, JSON.stringify(['Blankleaf', 'Oluwaseun']))
    const file = parseBackup(backupText([], DEFAULT_SETTINGS, Date.now(), []).text)
    expect(file.dictionary).toEqual(['Blankleaf', 'Oluwaseun'])
    localStorage.setItem(KEY, JSON.stringify(['Zanzibar']))
    await applyImport(planImport({}, new Set(), file), false)
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(['Zanzibar', 'Blankleaf', 'Oluwaseun'])
  })

  it('leave out what a damaged file could hold that isn’t a word', () => {
    const text = JSON.stringify({
      app: 'blankleaf',
      schemaVersion: 1,
      notes: [],
      dictionary: ['ok', 5, 'a'.repeat(200), 'two words', ''],
    })
    expect(parseBackup(text).dictionary).toEqual(['ok'])
  })
})

describe('a newer locked copy of a live pad note', () => {
  beforeAll(() => __setLockIterations(1000))
  afterAll(() => __setLockIterations(LOCK_ITERATIONS))

  it('is left out, so the pad keeps its text, and is counted as left out', async () => {
    const store = initStore(createAppStore())
    const s = store.getState
    const id = s().newNote({ content: 'shared text' })
    const pad = { id: 'p', role: 'owner', state: 'live' } as const
    store.setState({ notes: { ...s().notes, [id]: { ...s().notes[id], pad } } })
    const here = s().notes[id]
    const locked = await seal(await newLockKey('pw', id), 'shared text')
    const copy = { ...here, pad: undefined, content: '', locked, updatedAt: here.updatedAt + 1 }
    const backup = parseBackup(JSON.stringify(buildBackup([copy], DEFAULT_SETTINGS, 1)))
    const plan = planImport(s().notes, new Set(), backup)
    expect(plan.update.map((n) => n.id)).toEqual([id])
    expect(await applyImport(plan, false)).toEqual({ count: 0, livePadsKept: 1 })
    expect(s().notes[id]).toMatchObject({ content: 'shared text', pad })
    expect(s().notes[id].locked).toBeUndefined()
  })
})

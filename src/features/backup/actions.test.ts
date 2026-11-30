import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { fillDisk } from '../../../tests/fullDisk'
import { openDb } from '../../db/db'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { applyImport, exportAll, importFileList } from './actions'
import { backupText, parseBackup, planImport } from './backup'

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

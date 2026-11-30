import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { buildNotesZip, zipFileName } from './notesZip'

const NOW = Date.UTC(2026, 10, 19, 12)
const note = (patch: Partial<Note>): Note => ({
  ...newNoteDraft(NOW, DEFAULT_SETTINGS),
  ...patch,
})

async function open(blob: Blob) {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const files: Record<string, string> = {}
  for (const f of Object.values(zip.files)) if (!f.dir) files[f.name] = await f.async('string')
  return { zip, files }
}

/** The first file's time as unzip apps read it: its header's time and date (bytes 10 to 13). */
async function headerTime(blob: Blob) {
  const header = new DataView(await blob.arrayBuffer())
  const time = header.getUint16(10, true)
  const date = header.getUint16(12, true)
  return {
    year: 1980 + (date >> 9),
    month: (date >> 5) & 15,
    day: date & 31,
    hours: time >> 11,
    minutes: (time >> 5) & 63,
    seconds: (time & 31) * 2,
  }
}

/** The same fields for a time on this computer's clock. */
function localTime(t: number) {
  const d = new Date(t)
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hours: d.getHours(),
    minutes: d.getMinutes(),
    seconds: d.getSeconds(),
  }
}

describe('download all notes as a zip', () => {
  it('saves each note as a normal file in its own format', async () => {
    const { blob, count } = await buildNotesZip([
      note({ title: 'Plan', content: '# Plan', mode: 'markdown', language: 'markdown' }),
      note({ title: 'script', content: 'print(1)', language: 'python' }),
      note({ title: 'data', content: '{"a":1}', language: 'json' }),
      note({ title: null, content: 'Groceries\nmilk' }),
    ])
    const { files } = await open(blob)
    expect(files).toEqual({
      'Plan.md': '# Plan',
      'script.py': 'print(1)',
      'data.json': '{"a":1}',
      'Groceries.txt': 'Groceries\nmilk',
    })
    expect(count).toBe(4)
  })

  it('numbers notes that would get the same file name', async () => {
    const { blob } = await buildNotesZip([
      note({ title: 'Todo', content: 'a' }),
      note({ title: 'Todo', content: 'b' }),
      note({ title: 'todo', content: 'c' }),
    ])
    const { files } = await open(blob)
    expect(Object.keys(files).sort()).toEqual(['Todo (2).txt', 'Todo.txt', 'todo (3).txt'])
  })

  const bytes = (s: string) => new TextEncoder().encode(s).length
  const family = '👩‍👩‍👧‍👦' // one emoji, 25 bytes
  const accented = 'é' // é as a letter and its accent, 3 bytes

  it('keeps every file name within 255 bytes, unique, with emoji and letters whole', async () => {
    const long = 'a'.repeat(285)
    const { blob } = await buildNotesZip([
      note({ title: long, content: '1' }),
      note({ title: long, content: '2' }),
      note({ title: `${long}b`, content: '3' }),
      note({ title: family.repeat(20), content: '4' }),
      note({ title: accented.repeat(100), content: '5', language: 'python' }),
    ])
    const names = Object.keys((await open(blob)).files)
    expect(names).toHaveLength(5)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(5)
    for (const name of names) expect(bytes(name), name).toBeLessThanOrEqual(255)
    expect(names.find((n) => n.startsWith(family))).toMatch(/^(👩‍👩‍👧‍👦)+\.txt$/u)
    expect(names.find((n) => n.startsWith('e'))).toMatch(/^(é)+\.py$/u)
  })

  it('shortens a long name further to make room for its number', async () => {
    const notes = Array.from({ length: 101 }, (_, i) =>
      note({ title: 'a'.repeat(300), content: String(i), language: 'dockerfile' }),
    )
    const names = Object.keys((await open((await buildNotesZip(notes)).blob)).files)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(101)
    for (const name of names) expect(bytes(name), name).toBeLessThanOrEqual(255)
    expect(names).toContain(`${'a'.repeat(238)} (101).dockerfile`)
  })

  it('leaves out empty notes, the trash and locked notes, and counts the locked ones', async () => {
    const { blob, count, locked } = await buildNotesZip([
      note({ title: 'kept', content: 'x' }),
      note({ title: 'empty', content: '' }),
      note({ title: 'binned', content: 'x', deletedAt: NOW }),
      note({
        title: 'secret',
        content: '',
        locked: { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: 'o' },
      }),
    ])
    const { files } = await open(blob)
    expect(Object.keys(files)).toEqual(['kept.txt'])
    expect(count).toBe(1)
    expect(locked).toBe(1)
  })

  it('is named by the local date', () => {
    // Noon here, wherever "here" is: in UTC it can already be the next day, or still the last.
    expect(zipFileName(new Date(2026, 10, 19, 12).getTime())).toBe('blankleaf-notes-2026-11-19.zip')
  })
})

describe('file times in the zip', () => {
  // California, where 15:30 on a summer afternoon is 22:30 in UTC.
  beforeEach(() => vi.stubEnv('TZ', 'America/Los_Angeles'))
  afterEach(() => vi.unstubAllEnvs())

  it('a note edited at 15:30 unzips as 15:30, its local time, not 22:30', async () => {
    const edited = new Date(2026, 6, 14, 15, 30).getTime()
    expect(new Date(edited).getUTCHours()).toBe(22)
    const { blob } = await buildNotesZip([note({ title: 'a', content: 'x', editedAt: edited })])
    expect(await headerTime(blob)).toEqual({
      year: 2026,
      month: 7,
      day: 14,
      hours: 15,
      minutes: 30,
      seconds: 0,
    })
  })

  it('keeps each note’s last edit time on its file', async () => {
    const edited = Date.UTC(2026, 0, 2, 3, 4) // 19:04 on 1 January in California
    const { blob } = await buildNotesZip([note({ title: 'a', content: 'x', updatedAt: edited })])
    expect(await headerTime(blob)).toEqual(localTime(edited))
  })

  it('a pin or a trip to Trash since then doesn’t change that time', async () => {
    const edited = Date.UTC(2026, 0, 2, 3, 4)
    const n = note({ title: 'a', content: 'x', editedAt: edited, updatedAt: NOW })
    expect(await headerTime((await buildNotesZip([n])).blob)).toEqual(localTime(edited))
  })
})

describe('Download all notes as files', () => {
  it('the palette command downloads the zip', async () => {
    const { createAppStore, initStore } = await import('../../store/store')
    const { COMMANDS } = await import('../../commands/registry')
    const store = initStore(createAppStore())
    store.getState().updateContent(store.getState().newNote(), 'hello')
    const names: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download)
    })
    URL.createObjectURL ??= () => 'blob:x'
    URL.revokeObjectURL ??= () => {}
    const cmd = COMMANDS.find((c) => c.id === 'data.zip')!
    expect(cmd.title).toBe('Download all notes as files (.zip)')
    cmd.run({ store })
    await vi.waitFor(() => expect(names[0]).toMatch(/^blankleaf-notes-\d{4}-\d\d-\d\d\.zip$/))
    click.mockRestore()
  })
})

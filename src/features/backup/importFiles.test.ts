import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { fileToNote, isProbablyBinary, noteExportFile, noteFileBase } from './importFiles'

describe('fileToNote', () => {
  it('maps extensions to formats and names to titles', () => {
    expect(fileToNote('notes.md', '# hi', 5, DEFAULT_SETTINGS)).toMatchObject({
      title: 'notes',
      content: '# hi',
      mode: 'markdown',
      language: 'markdown',
      createdAt: 5,
      rev: 0,
    })
    expect(fileToNote('a.py', 'x', 5, DEFAULT_SETTINGS)).toMatchObject({
      language: 'python',
      wrap: false,
    })
    expect(fileToNote('server.log', 'x', 5, DEFAULT_SETTINGS).language).toBe('log')
    expect(fileToNote('README', 'x', 5, DEFAULT_SETTINGS)).toMatchObject({
      title: 'README',
      language: 'auto',
    })
    expect(fileToNote('user.rb', 'x', 5, DEFAULT_SETTINGS).language).toBe('ruby')
    expect(fileToNote('tasks.rake', 'x', 5, DEFAULT_SETTINGS).language).toBe('ruby')
    expect(fileToNote('Gemfile', 'x', 5, DEFAULT_SETTINGS).language).toBe('ruby')
    expect(fileToNote('Rakefile', 'x', 5, DEFAULT_SETTINGS).language).toBe('ruby')
    for (const [name, lang] of [
      ['App.kt', 'kotlin'],
      ['build.gradle.kts', 'kotlin'],
      ['Program.cs', 'csharp'],
      ['View.swift', 'swift'],
      ['init.lua', 'lua'],
      ['run.pl', 'perl'],
      ['deploy.ps1', 'powershell'],
      ['plot.R', 'r'],
      ['nginx.conf', 'nginx'],
      ['.env', 'ini'],
      ['app.properties', 'ini'],
      ['setup.cfg', 'ini'],
      ['main.scss', 'scss'],
      ['theme.less', 'less'],
    ])
      expect(fileToNote(name, 'x', 5, DEFAULT_SETTINGS).language, name).toBe(lang)
    expect(fileToNote('Dockerfile', 'FROM x', 5, DEFAULT_SETTINGS).language).toBe('dockerfile')
  })
})

describe('fileToNote names', () => {
  it('drops only an extension, not the rest of a name with a dot in it', () => {
    expect(fileToNote('Dr. Smith notes', 'x', 1, DEFAULT_SETTINGS).title).toBe('Dr. Smith notes')
    expect(fileToNote('notes.txt', 'x', 1, DEFAULT_SETTINGS).title).toBe('notes')
    expect(fileToNote('v2. plan.md', 'x', 1, DEFAULT_SETTINGS).title).toBe('v2. plan')
  })
})

describe('noteFileBase', () => {
  const draft = newNoteDraft(1, DEFAULT_SETTINGS)
  const base = (title: string) => noteFileBase({ ...draft, title })

  it('leaves out control characters', () => {
    expect(base('Name\tAge')).toBe('Name Age')
    expect(base('a\u0000b')).toBe('a b')
    expect(base('a\u0085b\u007f')).toBe('a b')
  })

  it('leaves out direction marks and zero-widths, so a name can’t read backwards', () => {
    expect(base('\u202Egnp.exe')).toBe('gnp.exe')
    for (const mark of ['\u202A', '\u202B', '\u202C', '\u202D', '\u2066', '\u2067', '\u2068'])
      expect(base(`a${mark}b\u2069`), JSON.stringify(mark)).toBe('ab')
    expect(base('a\u200Eb\u200Fc\u200Bd\uFEFF')).toBe('abcd')
    // An emoji's joiners are part of it.
    expect(base('👩‍👩‍👧 trip')).toBe('👩‍👩‍👧 trip')
  })

  it('makes no hidden dot-files, and no names ending in a dot or a space', () => {
    expect(base('...and then')).toBe('and then')
    expect(base('. hidden')).toBe('hidden')
    expect(base('The end...')).toBe('The end')
    expect(base('a\u0000')).toBe('a')
    expect(base('...')).toBe('Untitled')
  })

  it('never uses a name Windows reserves for devices', () => {
    for (const name of ['CON', 'prn', 'Aux', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9'])
      expect(base(name).toLowerCase(), name).not.toBe(name.toLowerCase())
    expect(base('con.txt')).not.toMatch(/^con\./i)
    expect(base('nul.tar.gz')).not.toMatch(/^nul\./i)
    // Names that only start like one are fine.
    expect(base('Console')).toBe('Console')
    expect(base('COM10')).toBe('COM10')
  })
})

describe('noteExportFile', () => {
  const draft = newNoteDraft(1, DEFAULT_SETTINGS)
  it('picks a file name and extension from title and format', () => {
    expect(noteExportFile({ ...draft, content: '' }).name).toBe('Untitled.txt')
    expect(
      noteExportFile({ ...draft, title: 'meeting notes', mode: 'markdown', language: 'markdown' })
        .name,
    ).toBe('meeting notes.md')
    expect(noteExportFile({ ...draft, title: 'a/b:c*?', language: 'python' }).name).toBe(
      'a-b-c--.py',
    )
    expect(noteExportFile({ ...draft, title: 'x', language: 'json' }).mime).toMatch(
      /^application\/json/,
    )
  })

  const bytes = (s: string) => new TextEncoder().encode(s).length

  it('shortens a long title to fit a file name, extension included', () => {
    const name = noteExportFile({ ...draft, title: 'a'.repeat(285) }).name
    expect(name).toMatch(/^a+\.txt$/)
    expect(bytes(name)).toBeLessThanOrEqual(255)
    // Room is kept for an extension, so a note downloaded on its own as .docx fits too.
    const base = noteFileBase({ ...draft, title: 'a'.repeat(285) })
    expect(bytes(`${base}.docx`)).toBeLessThanOrEqual(255)
  })

  it('cuts between characters: an emoji or an accented letter is never split', () => {
    const family = '👩‍👩‍👧‍👦' // one emoji, 25 bytes
    const emoji = noteExportFile({ ...draft, title: `${family.repeat(20)} trip` }).name
    expect(emoji).toMatch(/^(👩‍👩‍👧‍👦)+\.txt$/u)
    expect(bytes(emoji)).toBeLessThanOrEqual(255)
    const letters = noteExportFile({ ...draft, title: 'é'.repeat(100) }).name
    expect(letters).toMatch(/^(é)+\.txt$/u)
    expect(bytes(letters)).toBeLessThanOrEqual(255)
  })
})

describe('isProbablyBinary', () => {
  it('flags NUL bytes in the first 8KB', () => {
    expect(isProbablyBinary('hello')).toBe(false)
    expect(isProbablyBinary('PNG\0\0data')).toBe(true)
  })
})

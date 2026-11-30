import { describe, expect, it } from 'vitest'
import { WELCOME_CONTENT } from './defaults'
import { clip, hasWords, plainExcerpt, plainLine, shownLines } from './plainText'

describe('plainLine', () => {
  it('drops heading marks', () => {
    expect(plainLine('# Welcome to Blankleaf')).toBe('Welcome to Blankleaf')
    expect(plainLine('  ### Notes ###')).toBe('Notes')
    expect(plainLine('## Issue #')).toBe('Issue')
    // Not headings, or not the heading's marks.
    expect(plainLine('#todo')).toBe('#todo')
    expect(plainLine('# C#')).toBe('C#')
    expect(plainLine('####### seven')).toBe('####### seven')
  })

  it('drops list and number markers, task boxes and quote markers', () => {
    expect(plainLine('- milk')).toBe('milk')
    expect(plainLine('* eggs')).toBe('eggs')
    expect(plainLine('+ jam')).toBe('jam')
    expect(plainLine('  - nested')).toBe('nested')
    expect(plainLine('1. First')).toBe('First')
    expect(plainLine('2) Second')).toBe('Second')
    expect(plainLine('- [ ] fake')).toBe('fake')
    expect(plainLine('* [x] done')).toBe('done')
    expect(plainLine('> quoted')).toBe('quoted')
    expect(plainLine('>> - [X] # deep')).toBe('deep')
  })

  it('drops emphasis, strikethrough and code marks, keeping the words', () => {
    expect(plainLine('This is a **sample note**.')).toBe('This is a sample note.')
    expect(plainLine('*em*, _em_, ***both*** and __strong__')).toBe('em, em, both and strong')
    expect(plainLine('**bold *and em***')).toBe('bold and em')
    expect(plainLine('~~old~~ new, ~gone~')).toBe('old new, gone')
    expect(plainLine('run `npm i` now')).toBe('run npm i now')
    expect(plainLine('`` a ` b ``')).toBe('a ` b')
    // Marks inside code, or escaped, are text.
    expect(plainLine('`**not bold**`')).toBe('**not bold**')
    expect(plainLine('\\*not em\\* and 1\\. not a list')).toBe('*not em* and 1. not a list')
  })

  it('turns links and images into their text', () => {
    expect(plainLine('[Docs](https://example.com/a_(b) "Title") here')).toBe('Docs here')
    expect(plainLine('![logo](logo.png) Brand')).toBe('logo Brand')
    expect(plainLine('See [[Plan]] and [*the* list](x)')).toBe('See Plan and the list')
    expect(plainLine('<https://example.com/a_b_c> or <me@example.com>')).toBe(
      'https://example.com/a_b_c or me@example.com',
    )
  })

  it('keeps underscores inside words, and other text that isn’t Markdown', () => {
    for (const text of [
      'my_snake_case_var and file__name.txt',
      '_private_value',
      '2 * 3 * 4 = 24',
      'a ~ b ~ c, ~5 minutes, ~/dir/~x',
      '*nix and **kwargs',
      'C:\\Users\\me',
      '#hashtag [draft] a < b, I <3 it, List<3>',
      '-5 degrees, 3.14 is pi, +1',
      '->',
    ])
      expect(plainLine(text)).toBe(text)
  })
})

describe('HTML in a note', () => {
  it('shows its text, as the preview does', () => {
    expect(plainLine('<kbd>Ctrl</kbd> + <kbd>S</kbd> saves')).toBe('Ctrl + S saves')
    expect(plainLine('Before <!-- a note to self --> after')).toMatch(/^Before +after$/)
    expect(plainLine('a < b > c')).toBe('a < b > c')
  })

  it('skips a comment over several lines in excerpts', () => {
    const note = { content: '<!--\nhidden words\n-->\nshown words' }
    expect([...shownLines(note)].map((l) => l.text)).toEqual(['', '', '', 'shown words'])
    expect(plainExcerpt(note, note.content.indexOf('shown'), 5, 40)).toBe('shown words')
    // Starting inside the comment, too.
    const long = { content: `<!--\n${'hidden words\n'.repeat(20)}-->\nshown words` }
    expect(plainExcerpt(long, long.content.indexOf('shown'), 5, 12)).not.toContain('hidden')
  })
})

describe('hasWords', () => {
  it('is false for lines of marks alone', () => {
    for (const line of ['', '---', '***', '===', '| --- | :-: |', '```'])
      expect(hasWords(line)).toBe(false)
    for (const line of ['a', '1', '😀', 'é', '中文']) expect(hasWords(line)).toBe(true)
  })
})

describe('shownLines', () => {
  const texts = (content: string, language?: 'python') =>
    [...shownLines({ content, language })].map((l) => l.text)

  it('leaves fence lines out and code inside fences as typed', () => {
    expect(texts('```js\nconst a = `x` * 2 * y\n  ```\n**after**')).toEqual([
      '',
      'const a = `x` * 2 * y',
      '',
      'after',
    ])
    // A fence that's never closed runs to the end.
    expect(texts('~~~\n# not a heading')).toEqual(['', '# not a heading'])
  })

  it('keeps every line of a code note as typed', () => {
    expect(texts('def __init__(self):\n    return *args', 'python')).toEqual([
      'def __init__(self):',
      'return *args',
    ])
  })

  it('gives each line as typed, where it starts, and whether it’s code', () => {
    expect([...shownLines({ content: '- b\n```\nx' })]).toEqual([
      { raw: '- b', text: 'b', from: 0, code: false },
      { raw: '```', text: '', from: 4, code: false },
      { raw: 'x', text: 'x', from: 8, code: true },
    ])
  })
})

describe('clip', () => {
  it('never ends on half an emoji', () => {
    expect(clip('a'.repeat(39) + '😀 more', 40)).toBe('a'.repeat(39))
    expect(clip('short', 40)).toBe('short')
  })
})

describe('plainExcerpt', () => {
  const around = (content: string, word: string, size = 120, language?: 'python') =>
    plainExcerpt({ content, language }, content.indexOf(word), word.length, size)

  it('shows the words around a match as the preview does, on one line', () => {
    const text = around(WELCOME_CONTENT, 'sample')
    expect(text.startsWith('Welcome to Blankleaf This is a sample note. Change anything')).toBe(
      true,
    )
    expect(text).not.toMatch(/[#*]/)
    expect(text.endsWith('…')).toBe(true)
  })

  it('marks text left out at either end, and only then', () => {
    expect(around('hello needle', 'needle')).toBe('hello needle')
    const long = 'x '.repeat(100) + 'the needle ' + 'y '.repeat(100)
    const text = around(long, 'needle', 40)
    expect(text).toMatch(/^….*needle.*…$/)
    expect(text.length).toBeLessThanOrEqual(42)
  })

  it('never cuts an emoji in two', () => {
    for (let shift = 0; shift < 4; shift++) {
      const content = 'a'.repeat(shift) + '😀'.repeat(80) + 'needle' + '😀'.repeat(80)
      expect(around(content, 'needle').isWellFormed()).toBe(true)
    }
  })

  it('keeps code as typed', () => {
    expect(around('```py\nx = a*b*c # needle\n```', 'needle')).toBe('x = a*b*c # needle')
    expect(around('def __init__(self): # needle', 'needle', 120, 'python')).toBe(
      'def __init__(self): # needle',
    )
  })
})

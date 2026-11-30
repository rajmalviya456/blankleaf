import { displayTitle, TITLE_MAX } from './title'

describe('displayTitle', () => {
  it('uses the first non-empty line, trimmed', () => {
    expect(displayTitle({ title: null, content: '\n\n  hello world  \nmore' })).toBe('hello world')
  })

  it('cuts long first lines to 40 characters', () => {
    expect(TITLE_MAX).toBe(40)
    expect(displayTitle({ title: null, content: 'x'.repeat(60) })).toHaveLength(40)
  })

  it('falls back to Untitled for blank content', () => {
    expect(displayTitle({ title: null, content: '   \n ' })).toBe('Untitled')
    expect(displayTitle({ title: null, content: '' })).toBe('Untitled')
  })

  it('prefers an explicit title', () => {
    expect(displayTitle({ title: 'My note', content: 'abc' })).toBe('My note')
  })

  it('drops a Markdown heading’s # marks from the first line', () => {
    expect(displayTitle({ title: null, content: '# Trip to Lisbon\nmore' })).toBe('Trip to Lisbon')
    expect(displayTitle({ title: null, content: '  ### Notes  ' })).toBe('Notes')
    // Not a heading: no space after #, or nothing after the marks.
    expect(displayTitle({ title: null, content: '#todo' })).toBe('#todo')
    expect(displayTitle({ title: null, content: '##' })).toBe('##')
    // An explicit title is shown exactly as typed.
    expect(displayTitle({ title: '# Kept', content: 'abc' })).toBe('# Kept')
  })

  it('ignores a blank explicit title', () => {
    expect(displayTitle({ title: '  ', content: 'abc' })).toBe('abc')
  })
})

describe('displayTitle skips marker-only lines', () => {
  it('skips a code fence or front-matter line and uses the text after it', () => {
    expect(displayTitle({ title: '', content: '```js\nconst a = 1\n```' })).toBe('const a = 1')
    expect(displayTitle({ title: '', content: '---\ntitle: x\n---\nBody' })).toBe('title: x')
    expect(displayTitle({ title: '', content: '~~~\nhi' })).toBe('hi')
  })

  it('still names a note that holds only markers', () => {
    expect(displayTitle({ title: '', content: '```' })).toBe('```')
  })
})

describe('displayTitle cut', () => {
  it('never cuts an emoji in half', () => {
    const t = displayTitle({ title: null, content: 'a'.repeat(TITLE_MAX - 1) + '😀 more' })
    expect(t).toBe('a'.repeat(TITLE_MAX - 1))
    expect(t.isWellFormed()).toBe(true)
  })

  it('cuts after the Markdown is gone, so the title is 40 characters of words', () => {
    expect(displayTitle({ title: null, content: `**${'a'.repeat(50)}**` })).toBe('a'.repeat(40))
  })
})

describe('displayTitle reads Markdown as the preview shows it', () => {
  const title = (content: string) => displayTitle({ title: null, content })

  it('drops list markers, task boxes, quotes, emphasis, code and link marks', () => {
    expect(title('- [ ] fake')).toBe('fake')
    expect(title('> **Quote** me')).toBe('Quote me')
    expect(title('This is a **sample note**.')).toBe('This is a sample note.')
    expect(title('1. [Docs](https://example.com) and `code`')).toBe('Docs and code')
    expect(title('~~draft~~ Final plan')).toBe('draft Final plan')
  })

  it('skips lines with no words', () => {
    expect(title('- [ ]\n| --- |\n***\n\nReal title')).toBe('Real title')
    // A note of marks alone is still named by them.
    expect(title('- [ ]')).toBe('- [ ]')
  })

  it('keeps snake_case and other text that isn’t Markdown', () => {
    expect(title('my_snake_case_var = 2 * 3')).toBe('my_snake_case_var = 2 * 3')
    expect(title('#hashtag and C:\\Users')).toBe('#hashtag and C:\\Users')
  })

  it('leaves code as typed: a code note, or the code in a fence', () => {
    const code = (content: string) => displayTitle({ title: null, content, language: 'python' })
    expect(code('def __init__(self):')).toBe('def __init__(self):')
    // As before, a comment that looks like a heading loses its #.
    expect(code('# Fetch the weather\nimport requests')).toBe('Fetch the weather')
    expect(title('```py\nx = a*b*c\n```')).toBe('x = a*b*c')
  })
})

describe('titles made from text that shows nothing, or shows differently', () => {
  const title = (content: string) => displayTitle({ title: null, content })

  it('skip a first line of invisible characters (zero-width, direction marks)', () => {
    for (const mark of ['​', '‍', '‎', '‏', '⁠', '­'])
      expect(title(`${mark}\nShopping`), JSON.stringify(mark)).toBe('Shopping')
    // A name made only of them is no name either.
    expect(displayTitle({ title: '​', content: 'Shopping' })).toBe('Shopping')
  })

  it('read a table’s first row as its words, as the preview shows them', () => {
    expect(title('| Name | Age |\n| --- | --- |\n| Sam | 9 |')).toBe('Name Age')
  })

  it('never cut a flag, a family or a keycap in half', () => {
    expect(title('a'.repeat(38) + '🇯🇵 trip')).toBe('a'.repeat(38))
    expect(title('a'.repeat(37) + '👨‍👩‍👧 family')).toBe('a'.repeat(37))
    expect(title('a'.repeat(39) + '1️⃣ first')).toBe('a'.repeat(39))
  })

  it('show HTML’s text, as the preview does: tags dropped, comments skipped', () => {
    expect(title('<!-- todo -->\nReal title')).toBe('Real title')
    expect(title('<!--\nhidden\n-->\nReal title')).toBe('Real title')
    expect(title('<h1 align="center">Blankleaf</h1>')).toBe('Blankleaf')
    expect(title('<div align="center">\n\n<img src="logo.png">\n\n# Blankleaf\n</div>')).toBe(
      'Blankleaf',
    )
    // Text that only has a < or > in it stays as typed.
    expect(title('a < b')).toBe('a < b')
    expect(title('I <3 it')).toBe('I <3 it')
    expect(title('email <x@y>')).toBe('email <x@y>')
    expect(title('`<b>` is bold')).toBe('<b> is bold')
  })
})

describe('titles from a line with angle brackets', () => {
  const title = (content: string) => displayTitle({ title: null, content })
  it('keep words in angle brackets that aren’t HTML (types, placeholders)', () => {
    expect(title('Vec<String> notes')).toBe('Vec<String> notes')
    expect(title('List<T> and Map<K, V>')).toBe('List<T> and Map<K, V>')
  })
  it('still drop real HTML tags', () => {
    expect(title('<h1 align="center">Blankleaf</h1>')).toBe('Blankleaf')
    expect(title('Press <kbd>Ctrl</kbd>')).toBe('Press Ctrl')
  })
})

describe('a title after a comment', () => {
  it('starts after the comment, whichever way it ends', () => {
    for (const end of ['-->', '--!>'])
      expect(displayTitle({ title: null, content: `<!--\nold\n${end}Trip plan` }), end).toBe(
        'Trip plan',
      )
  })
})

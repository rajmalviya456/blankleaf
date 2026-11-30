import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import type { LanguageId } from '../../domain/types'
import { toastStore } from '../../ui/toast'
import { canFormat, formatCode, runFormatCode } from './formatCode'
import { TransformError } from './transforms'

describe('formatCode', () => {
  it('formats JavaScript and TypeScript', async () => {
    expect(await formatCode('const a={b:1,c:[1,2]}', 'javascript')).toBe(
      'const a = { b: 1, c: [1, 2] };\n',
    )
    expect(await formatCode('function f(x:number){return x*2}', 'typescript')).toBe(
      'function f(x: number) {\n  return x * 2;\n}\n',
    )
  })

  it('formats CSS, SCSS and Less', async () => {
    expect(await formatCode('a{color:red;margin:0}', 'css')).toBe(
      'a {\n  color: red;\n  margin: 0;\n}\n',
    )
    expect(await formatCode('.a{.b{color:red}}', 'scss')).toBe(
      '.a {\n  .b {\n    color: red;\n  }\n}\n',
    )
    expect(await formatCode('@c:red;.a{color:@c}', 'less')).toContain('color: @c;')
  })

  it('formats HTML', async () => {
    expect(await formatCode('<div><p>Hi</p></div>', 'html')).toBe('<div><p>Hi</p></div>\n')
    expect(await formatCode('<ul><li>a</li><li>b</li></ul>', 'html')).toContain('<li>a</li>')
  })

  it('formats SQL with capital keywords', async () => {
    expect(await formatCode('select id,name from users where id=1', 'sql')).toBe(
      'SELECT\n  id,\n  name\nFROM\n  users\nWHERE\n  id = 1',
    )
  })

  it('formats the SQL of Postgres, SQL Server, MySQL and SQLite', async () => {
    expect(await formatCode('select id::text from users where id = $1', 'sql')).toBe(
      'SELECT\n  id::text\nFROM\n  users\nWHERE\n  id = $1',
    )
    expect(await formatCode('select * from users where id = @id', 'sql')).toBe(
      'SELECT\n  *\nFROM\n  users\nWHERE\n  id = @id',
    )
    expect(await formatCode('select * from users where id = :id', 'sql')).toBe(
      'SELECT\n  *\nFROM\n  users\nWHERE\n  id = :id',
    )
    expect(await formatCode('select [name] from users', 'sql')).toBe(
      'SELECT\n  [name]\nFROM\n  users',
    )
    expect(await formatCode('create table t (tags text[])', 'sql')).toBe(
      'CREATE TABLE t (tags TEXT[])',
    )
  })

  it('keeps whole what only some databases write: ->>, #temp, E’…’', async () => {
    expect(await formatCode("select data->>'name' from t", 'sql')).toBe(
      "SELECT\n  data ->> 'name'\nFROM\n  t",
    )
    expect(await formatCode('select #x from t', 'sql')).toBe('SELECT\n  #x\nFROM\n  t')
    expect(await formatCode("select E'a\\'b'", 'sql')).toBe("SELECT\n  E'a\\'b'")
    expect(await formatCode('select * from t where a=-1', 'sql')).toBe(
      'SELECT\n  *\nFROM\n  t\nWHERE\n  a = -1',
    )
  })

  it('names the line of a mistake in SQL once', async () => {
    const e = await formatCode('select 1;\nselect (1', 'sql').catch((x) => x)
    expect(e).toBeInstanceOf(TransformError)
    expect(e.message).toMatch(/^Couldn’t format: .+, line 2$/)
    expect(e.message.match(/\bline\b/g)).toHaveLength(1)
  })

  it('formats YAML and Markdown', async () => {
    expect(await formatCode('a:   1\nb:\n    - x', 'yaml')).toBe('a: 1\nb:\n  - x\n')
    expect(await formatCode('#  Title\n*  one\n*  two', 'markdown')).toBe(
      '# Title\n\n- one\n- two\n',
    )
  })

  it('uses the note’s indent', async () => {
    expect(await formatCode('if(a){b()}', 'javascript', '    ')).toBe('if (a) {\n    b();\n}\n')
    expect(await formatCode('if(a){b()}', 'javascript', '\t')).toBe('if (a) {\n\tb();\n}\n')
  })

  it('explains code it can’t read, with the line', async () => {
    const e = await formatCode('const a = {\n  b: ', 'javascript').catch((x) => x)
    expect(e).toBeInstanceOf(TransformError)
    expect(e.message).toMatch(/^Couldn’t format: .*line 2/)
  })

  it('knows which formats it can do', () => {
    for (const id of [
      'javascript',
      'typescript',
      'css',
      'scss',
      'less',
      'html',
      'sql',
      'yaml',
      'markdown',
    ] as const)
      expect(canFormat(id)).toBe(true)
    for (const id of ['python', 'auto', 'plaintext', 'json'] as const)
      expect(canFormat(id)).toBe(false)
  })
})

describe('Format code on a selection', () => {
  /** The note after formatting `from`–`to` of `doc` as `language`. */
  async function formatted(doc: string, from: number, to: number, language: LanguageId) {
    const view = new EditorView({
      state: EditorState.create({ doc, selection: EditorSelection.single(from, to) }),
    })
    await runFormatCode(view, language)
    const out = view.state.doc.toString()
    view.destroy()
    return out
  }

  it('keeps the selected lines’ indent and adds no newline after them', async () => {
    const doc = 'server:\n  port: 80\n  host:   x\nother: 1'
    expect(await formatted(doc, 8, 30, 'yaml')).toBe('server:\n  port: 80\n  host: x\nother: 1')
    // Taking the line break too keeps just that one.
    expect(await formatted(doc, 8, 31, 'yaml')).toBe('server:\n  port: 80\n  host: x\nother: 1')
    expect(await formatted('function f() {\n  if(a){b()}\n}', 15, 27, 'javascript')).toBe(
      'function f() {\n  if (a) {\n    b();\n  }\n}',
    )
  })

  it('from mid-line, formats just the selected text', async () => {
    const doc = 'a:\n  b: {x:   1,\n    y: 2}'
    expect(await formatted(doc, doc.indexOf('{'), doc.length, 'yaml')).toBe(
      'a:\n  b: { x: 1, y: 2 }',
    )
  })

  it('names a mistake by its line in the note, not in the selection', async () => {
    const doc = '-- one\n-- two\nselect 1;\nselect 2;\nselect (1\n-- end'
    const from = doc.indexOf('select 1')
    expect(await formatted(doc, from, doc.indexOf('\n-- end'), 'sql')).toBe(doc)
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/^Couldn’t format: .+, line 5$/)
  })
})

describe('Format code keeps the cursor where it was', () => {
  /** The note and its cursor after formatting `doc`, with the cursor at `at`, as `language`. */
  async function formatAt(doc: string, at: number, language: LanguageId) {
    const view = new EditorView({
      state: EditorState.create({ doc, selection: EditorSelection.cursor(at) }),
    })
    await runFormatCode(view, language)
    const out = { text: view.state.doc.toString(), head: view.state.selection.main.head }
    view.destroy()
    return out
  }

  it('before the same character, though semicolons were added above it', async () => {
    const doc = 'let a=1\nlet b=2\nlet c=3'
    const { text, head } = await formatAt(doc, doc.indexOf('=3'), 'javascript')
    expect(text).toBe('let a = 1;\nlet b = 2;\nlet c = 3;\n')
    expect(head).toBe(text.indexOf('= 3'))
  })

  it('at the end of a line, after what was added there', async () => {
    const doc = 'let a=1\nlet b=2'
    const { text, head } = await formatAt(doc, doc.indexOf('\n'), 'javascript')
    expect(head).toBe(text.indexOf(';') + 1)
  })

  it('in SQL, whose keywords change case', async () => {
    const doc = 'select id,name from users where id=1'
    const { text, head } = await formatAt(doc, doc.indexOf('users'), 'sql')
    expect(head).toBe(text.indexOf('users'))
  })
})

describe('Format code before its formatter has downloaded', () => {
  /** A fresh formatCode whose `formatter` module fails to download once (offline, first use). */
  async function offlineOnce(formatter: string) {
    vi.resetModules()
    let fails = 1
    vi.doMock(formatter, async (importOriginal) => {
      if (fails-- > 0)
        throw new TypeError(
          'Failed to fetch dynamically imported module: https://x.dev/blankleaf/assets/formatters/standalone-1.js',
        )
      return importOriginal()
    })
    onTestFinished(() => void vi.doUnmock(formatter))
    return (await import('./formatCode')).formatCode
  }

  it('says it needs a connection rather than the browser’s error, and works the next time', async () => {
    const format = await offlineOnce('prettier/standalone')
    const e = await format('const a={b:1}', 'javascript').catch((x) => x)
    expect(e.message).toBe('Format code needs a connection the first time it’s used.')
    expect(e.message).not.toMatch(/dynamically imported module|https?:/)
    // Back online.
    expect(await format('const a={b:1}', 'javascript')).toBe('const a = { b: 1 };\n')
  })

  it('says the same for SQL', async () => {
    const format = await offlineOnce('sql-formatter')
    const e = await format('select 1', 'sql').catch((x) => x)
    expect(e.message).toBe('Format code needs a connection the first time it’s used.')
    expect(await format('select 1', 'sql')).toBe('SELECT\n  1')
  })
})

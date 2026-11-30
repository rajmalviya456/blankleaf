/**
 * Format code: Prettier for JavaScript, TypeScript, CSS, SCSS, Less, HTML, YAML and Markdown,
 * and sql-formatter for SQL. Each formatter loads the first time it's used, never at startup.
 * (JSON has its own Format JSON, which keeps big numbers exact.)
 */
import type { LanguageId } from '../../domain/types'
import type { EditorView } from '@codemirror/view'
import type { FormatOptionsWithLanguage } from 'sql-formatter'
import { canFormat, type FORMATTABLE } from './textTools'
import { applyToText, TransformError } from './transforms'

type Prettier = { parser: string; plugins: () => Promise<unknown[]> }

const plugin = (p: Promise<{ default?: unknown }>) => p.then((m) => m.default ?? m)
const estree = () => plugin(import('prettier/plugins/estree'))

/** Every language Format code offers, but SQL (sql-formatter's). */
const PRETTIER: Record<Exclude<(typeof FORMATTABLE)[number], 'sql'>, Prettier> = {
  javascript: {
    parser: 'babel',
    plugins: () => Promise.all([plugin(import('prettier/plugins/babel')), estree()]),
  },
  // Babel reads TypeScript too, and is a fraction of the size of the TypeScript plugin.
  typescript: {
    parser: 'babel-ts',
    plugins: () => Promise.all([plugin(import('prettier/plugins/babel')), estree()]),
  },
  css: { parser: 'css', plugins: () => Promise.all([plugin(import('prettier/plugins/postcss'))]) },
  scss: {
    parser: 'scss',
    plugins: () => Promise.all([plugin(import('prettier/plugins/postcss'))]),
  },
  less: {
    parser: 'less',
    plugins: () => Promise.all([plugin(import('prettier/plugins/postcss'))]),
  },
  html: {
    parser: 'html',
    // Scripts and styles inside the page get formatted too.
    plugins: () =>
      Promise.all([
        plugin(import('prettier/plugins/html')),
        plugin(import('prettier/plugins/babel')),
        estree(),
        plugin(import('prettier/plugins/postcss')),
      ]),
  },
  yaml: { parser: 'yaml', plugins: () => Promise.all([plugin(import('prettier/plugins/yaml'))]) },
  markdown: {
    parser: 'markdown',
    plugins: () => Promise.all([plugin(import('prettier/plugins/markdown'))]),
  },
}

export { canFormat }

/**
 * A parser's error, shortened to its first line, and the line it names: Prettier ends with
 * "(2:5)", sql-formatter with "at line 2 column 5.".
 */
function problem(e: unknown): { what: string; line?: number } {
  const first = (e instanceof Error ? e.message : String(e)).split('\n')[0]
  const at = /\s*(?:\((\d+):\d+\)|\bat line (\d+) column \d+\.?)\s*$/.exec(first)
  return at ? { what: first.slice(0, at.index), line: Number(at[1] ?? at[2]) } : { what: first }
}

/**
 * SQL is written for one database or another, so each is tried until one reads it: standard
 * SQL, then Postgres (`::text`, `$1`, `text[]`, and `:id` or `@id` parameters), SQL Server
 * (`[name]`, `#temp`, `N'…'`), MySQL (backticks) and SQLite.
 */
const SQL_DIALECTS: FormatOptionsWithLanguage[] = [
  { language: 'sql' },
  { language: 'postgresql', paramTypes: { numbered: ['$'], named: [':', '@'] } },
  { language: 'tsql' },
  { language: 'mysql' },
  { language: 'sqlite' },
]

const SQL_OPERATOR = /[-*/<>=~!%^&|@#:]/
const SQL_NAME_START = /[@#:$]/
const SQL_WORD = /[\p{L}\p{N}_]/u

/**
 * Whether `out`, `sql` formatted, keeps every symbol whole. A dialect that doesn't know one
 * spaces it out, which changes what the code says: `->>` as `- > >`, `@id` as `@ id`, `N'…'`
 * as `N '…'`, or `= :id` as `=:id`.
 */
function keepsSymbols(sql: string, out: string): boolean {
  // Each character that isn't a space, with the spaces before it.
  const a = sql.match(/\s*\S/g) ?? []
  const b = out.match(/\s*\S/g) ?? []
  if (a.length !== b.length) return false
  for (let i = 1; i < a.length; i++) {
    const x = a[i - 1].slice(-1)
    const y = a[i].slice(-1)
    if (y.toLowerCase() !== b[i].slice(-1).toLowerCase()) return false
    const apart = a[i].length > 1
    if (apart === b[i].length > 1) continue
    const symbol = SQL_OPERATOR.test(x) && SQL_OPERATOR.test(y)
    if (apart) {
      if (symbol) return false
      continue
    }
    // A sign may go apart from what's before it (`=-1` as `= -1`); a string's N or E may not.
    const prefix =
      /[a-z]/i.test(x) &&
      /['"]/.test(y) &&
      (i < 2 || a[i - 1].length > 1 || !SQL_WORD.test(a[i - 2].slice(-1)))
    if ((symbol && y !== '-') || (SQL_NAME_START.test(x) && SQL_WORD.test(y)) || prefix)
      return false
  }
  return true
}

/** How far into the text a parse error is ("at line 2 column 5"). */
function reach(e: unknown): number {
  const at = /at line (\d+) column (\d+)/.exec(String(e))
  return at ? Number(at[1]) * 1e6 + Number(at[2]) : 0
}

async function formatSql(text: string, tabWidth: number, useTabs: boolean): Promise<string> {
  const { format } = await download(import('sql-formatter'))
  let read: string | undefined
  let error: unknown
  for (const dialect of SQL_DIALECTS) {
    try {
      const out = format(text, { ...dialect, keywordCase: 'upper', tabWidth, useTabs })
      if (keepsSymbols(text, out)) return out
      read ??= out
    } catch (e) {
      // The mistake furthest in is from the dialect that read the most of the text.
      if (error === undefined || reach(e) > reach(error)) error = e
    }
  }
  if (read !== undefined) return read
  throw error
}

/**
 * A formatter's code, which isn't saved for offline use until it's first used (it's big). A
 * download that fails says so, rather than the browser's own error with the file's address, and
 * the next try downloads it again.
 */
async function download<T>(code: Promise<T>): Promise<T> {
  try {
    return await code
  } catch {
    throw new TransformError('Format code needs a connection the first time it’s used.')
  }
}

/**
 * `indent` is the note's indent unit: spaces, or a tab. `line` is the note's line the text
 * starts on, so a mistake is named by its line in the note.
 */
export async function formatCode(
  text: string,
  language: LanguageId,
  indent = '  ',
  line = 1,
): Promise<string> {
  const useTabs = indent.includes('\t')
  const width = useTabs ? 2 : indent.length || 2
  try {
    if (language === 'sql') return await formatSql(text, width, useTabs)
    const how = (PRETTIER as Partial<Record<LanguageId, Prettier>>)[language]
    if (!how) throw new TransformError('This format can’t be formatted yet.')
    const [{ format }, plugins] = await download(
      Promise.all([import('prettier/standalone'), how.plugins()]),
    )
    return await format(text, {
      parser: how.parser,
      plugins: plugins as never,
      tabWidth: width,
      useTabs,
    })
  } catch (e) {
    if (e instanceof TransformError) throw e
    const { what, line: at } = problem(e)
    throw new TransformError(`Couldn’t format: ${what}${at ? `, line ${line + at - 1}` : ''}`)
  }
}

/** The leading spaces and tabs that all of `lines` with text in them share. */
function sharedIndent(lines: string[]): string {
  const indents = lines.filter((l) => /[^ \t]/.test(l)).map((l) => /^[ \t]*/.exec(l)![0])
  if (!indents.length) return ''
  return indents.reduce((a, b) => {
    let i = 0
    while (i < a.length && a[i] === b[i]) i++
    return a.slice(0, i)
  })
}

/**
 * Format a selection as a piece of the note: the indent its lines share comes off for the
 * formatter and goes back on after, and it ends in a line break only if the selection did.
 * From mid-line, the first line has no indent of its own, so the text is formatted as it is.
 */
async function formatSelection(text: string, language: LanguageId, indent: string, line: number) {
  const lines = text.split('\n')
  const base = sharedIndent(lines)
  // Only blank lines can be shorter than the shared indent.
  const inner = lines.map((l) => (l.startsWith(base) ? l.slice(base.length) : '')).join('\n')
  const out = await formatCode(inner, language, indent, line)
  return out
    .replace(/\n*$/, /\n*$/.exec(text)![0])
    .split('\n')
    .map((l) => (l ? base + l : l))
    .join('\n')
}

/** Format the selection (or the whole note) as `language`; problems become a toast. */
export async function runFormatCode(view: EditorView, language: LanguageId): Promise<void> {
  const selection = view.state.selection.ranges.some((r) => !r.empty)
  try {
    await applyToText(view, (text, indent, line) =>
      (selection ? formatSelection : formatCode)(text, language, indent, line),
    )
  } catch (e) {
    const { toast } = await import('../../ui/toast')
    toast(e instanceof TransformError ? e.message : 'Couldn’t format this code.', { tone: 'warn' })
  }
}

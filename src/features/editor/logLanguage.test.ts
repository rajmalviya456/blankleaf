import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { classHighlighter, highlightTree } from '@lezer/highlight'
import { logLanguage } from './logLanguage'

/** The highlighted pieces of a log line, as [text, class]. */
function tokens(line: string): [string, string][] {
  const state = EditorState.create({ doc: line, extensions: [logLanguage] })
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!
  const out: [string, string][] = []
  highlightTree(tree, classHighlighter, (from, to, cls) => out.push([line.slice(from, to), cls]))
  return out
}

describe('log highlighting', () => {
  it('an apostrophe in a word starts no string', () => {
    expect(tokens("ERROR Can't reach https://api.example.com (took 30s)")).toEqual([
      ['ERROR', 'tok-invalid'],
      ['https://api.example.com', 'tok-link'],
      ['30s', 'tok-number'],
    ])
  })

  it('levels and numbers count only as whole words', () => {
    expect(tokens('Took the notebook to user42 for a stacktrace')).toEqual([])
    expect(tokens('INFO ok: user 42 at trace=on')).toEqual([
      ['INFO', 'tok-atom'],
      ['ok', 'tok-atom'],
      ['42', 'tok-number'],
      ['trace', 'tok-comment'],
    ])
  })

  it('a quote is a string only when it closes on the same line', () => {
    expect(tokens(`WARN said "hi there" and 'bye'`)).toEqual([
      ['WARN', 'tok-keyword'],
      ['"hi there"', 'tok-string'],
      ["'bye'", 'tok-string'],
    ])
    expect(tokens('WARN "not closed, 42 left')).toEqual([
      ['WARN', 'tok-keyword'],
      ['42', 'tok-number'],
    ])
  })

  it('still marks timestamps and levels at the start', () => {
    expect(tokens('2026-11-16 12:01:03 DEBUG boot ok')).toEqual([
      ['2026-11-16 12:01:03', 'tok-meta'],
      ['DEBUG', 'tok-comment'],
      ['ok', 'tok-atom'],
    ])
    expect(tokens('[12:01:05] ERROR: failed')).toEqual([
      ['[12:01:05]', 'tok-meta'],
      ['ERROR', 'tok-invalid'],
    ])
  })
})

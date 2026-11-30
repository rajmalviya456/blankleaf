import { EditorSelection, EditorState } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  insertCodeBlock,
  insertLink,
  insertText,
  setHeading,
  toggleInline,
  toggleLinePrefix,
} from './editCommands'
import { changeCase, dedupeLines, sortLines, trimLines } from './textEdits'

const views: EditorView[] = []
afterEach(() => views.splice(0).forEach((v) => v.destroy()))

/** `[` and `]` mark the selection; a lone `|` marks the cursor. */
function make(src: string): EditorView {
  let doc = src
  let sel: EditorSelection
  const a = doc.indexOf('[')
  if (a >= 0) {
    doc = doc.replace('[', '')
    const b = doc.indexOf(']')
    doc = doc.replace(']', '')
    sel = EditorSelection.single(a, b)
  } else {
    const c = Math.max(0, doc.indexOf('|'))
    doc = doc.replace('|', '')
    sel = EditorSelection.single(c)
  }
  const view = new EditorView({
    state: EditorState.create({ doc, selection: sel, extensions: [history()] }),
  })
  views.push(view)
  return view
}
/** A view on `doc` with these selection ranges (`[at]` alone is a cursor). */
function withRanges(doc: string, ...ranges: [number, number?][]): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges.map(([a, b = a]) => EditorSelection.range(a, b))),
      extensions: [history(), EditorState.allowMultipleSelections.of(true)],
    }),
  })
  views.push(view)
  return view
}
const all = (doc: string) => withRanges(doc, [0, doc.length])
const selectAll = (v: EditorView) =>
  v.dispatch({ selection: EditorSelection.single(0, v.state.doc.length) })
const text = (v: EditorView) => v.state.doc.toString()
const selected = (v: EditorView) => {
  const r = v.state.selection.main
  return v.state.sliceDoc(r.from, r.to)
}

describe('toggleInline', () => {
  it('wraps the selection and keeps it selected', () => {
    const v = make('ship [tabs] now')
    toggleInline(v, '**')
    expect(text(v)).toBe('ship **tabs** now')
    expect(selected(v)).toBe('tabs')
  })
  it('unwraps when already wrapped', () => {
    const v = make('ship **[tabs]** now')
    toggleInline(v, '**')
    expect(text(v)).toBe('ship tabs now')
    expect(selected(v)).toBe('tabs')
  })
  it('inserts empty markers at the cursor and puts the cursor between them', () => {
    const v = make('a |b')
    toggleInline(v, '`')
    expect(text(v)).toBe('a ``b')
    expect(v.state.selection.main.head).toBe(3)
  })
  it('is one undo step', () => {
    const v = make('[x]')
    toggleInline(v, '~~')
    undo(v)
    expect(text(v)).toBe('x')
  })
  it('bolds a whole line without its line break, and takes it off again', () => {
    // A triple-click selects the line break too.
    const v = make('[hello\n]world')
    toggleInline(v, '**')
    expect(text(v)).toBe('**hello**\nworld')
    expect(selected(v)).toBe('hello')
    toggleInline(v, '**')
    expect(text(v)).toBe('hello\nworld')
  })
  it('leaves space at either end of the selection outside the marks', () => {
    const v = make('say[ hello ]now')
    toggleInline(v, '**')
    expect(text(v)).toBe('say **hello** now')
    expect(selected(v)).toBe('hello')
  })
  it('formats each selected line on its own, after its list, quote or heading marker', () => {
    const v = make('[- a\n- b]')
    toggleInline(v, '**')
    expect(text(v)).toBe('- **a**\n- **b**')
    toggleInline(v, '**')
    expect(text(v)).toBe('- a\n- b')
    const w = all('1. one\n\n> two\n## three\n- [ ] four ')
    toggleInline(w, '_')
    expect(text(w)).toBe('1. _one_\n\n> _two_\n## _three_\n- [ ] _four_ ')
    toggleInline(w, '_')
    expect(text(w)).toBe('1. one\n\n> two\n## three\n- [ ] four ')
    undo(w)
    expect(text(w)).toBe('1. _one_\n\n> _two_\n## _three_\n- [ ] _four_ ')
  })
  it('makes a line with some bold words in it all bold, without unbolding them', () => {
    const v = all('**Note:** see **docs**')
    toggleInline(v, '**')
    expect(text(v)).toBe('**Note: see docs**')
    expect(selected(v)).toBe('Note: see docs')
    toggleInline(v, '**')
    expect(text(v)).toBe('Note: see docs')
    const w = make('[see **docs** now]')
    toggleInline(w, '**')
    expect(text(w)).toBe('**see docs now**')
    expect(selected(w)).toBe('see docs now')
    const x = make('**[a** b **c]**')
    toggleInline(x, '**')
    expect(text(x)).toBe('**a b c**')
    const y = all('_a_ and _b_')
    toggleInline(y, '_')
    expect(text(y)).toBe('_a and b_')
    const z = all('**a**\nb **c**')
    toggleInline(z, '**')
    expect(text(z)).toBe('**a**\n**b c**')
    toggleInline(z, '**')
    expect(text(z)).toBe('a\nb c')
  })
  it('italicises part of a word with *, keeping its underscores (snake_case, __init__)', () => {
    const v = withRanges('my_var_name', [3, 6])
    toggleInline(v, '_')
    expect(text(v)).toBe('my_*var*_name')
    expect(selected(v)).toBe('var')
    toggleInline(v, '_')
    expect(text(v)).toBe('my_var_name')
    const w = withRanges('__init__', [2, 6])
    toggleInline(w, '_')
    expect(text(w)).toBe('__*init*__')
    // A double-click selects all of it.
    const x = all('__init__')
    toggleInline(x, '_')
    expect(text(x)).toBe('*__init__*')
    toggleInline(x, '_')
    expect(text(x)).toBe('__init__')
    const y = all('my_var and _x_')
    toggleInline(y, '_')
    expect(text(y)).toBe('_my_var and x_')
    toggleInline(y, '_')
    expect(text(y)).toBe('my_var and x')
    // Bold's stars are not a word: italic in bold is still _.
    const z = make('**[bold]**')
    toggleInline(z, '_')
    expect(text(z)).toBe('**_bold_**')
  })
})

describe('line prefixes', () => {
  it('sets, changes and clears a heading', () => {
    const v = make('Ti|tle')
    setHeading(v, 2)
    expect(text(v)).toBe('## Title')
    setHeading(v, 1)
    expect(text(v)).toBe('# Title')
    setHeading(v, 0)
    expect(text(v)).toBe('Title')
  })
  it('toggles a bullet on every selected line', () => {
    const v = make('[a\nb]')
    toggleLinePrefix(v, '- ')
    expect(text(v)).toBe('- a\n- b')
    toggleLinePrefix(v, '- ')
    expect(text(v)).toBe('a\nb')
  })
  it('numbers lines in order', () => {
    const v = make('[a\nb\nc]')
    toggleLinePrefix(v, '1. ')
    expect(text(v)).toBe('1. a\n2. b\n3. c')
  })
  it('quotes a line', () => {
    const v = make('hi|')
    toggleLinePrefix(v, '> ')
    expect(text(v)).toBe('> hi')
  })
  it('clears a checklist whether its boxes are ticked or not', () => {
    const v = all('- [x] shipped\n- [ ] todo')
    toggleLinePrefix(v, '- [ ] ')
    expect(text(v)).toBe('shipped\ntodo')
  })
  it('keeps a ticked box when it turns more lines into a checklist', () => {
    const v = all('- [x] shipped\nmilk')
    toggleLinePrefix(v, '- [ ] ')
    expect(text(v)).toBe('- [x] shipped\n- [ ] milk')
  })
  it('quotes list items around their markers, and unquotes only the quote', () => {
    const v = all('- [x] shipped\n- milk\n1. first')
    toggleLinePrefix(v, '> ')
    expect(text(v)).toBe('> - [x] shipped\n> - milk\n> 1. first')
    selectAll(v)
    toggleLinePrefix(v, '> ')
    expect(text(v)).toBe('- [x] shipped\n- milk\n1. first')
  })
  it('finds a nested item’s marker after its indent', () => {
    const v = all('- a\n  - b')
    toggleLinePrefix(v, '- ')
    expect(text(v)).toBe('a\n  b')
    selectAll(v)
    toggleLinePrefix(v, '- ')
    expect(text(v)).toBe('- a\n  - b')
    const w = all('1. a\n   1. b')
    toggleLinePrefix(w, '1. ')
    expect(text(w)).toBe('a\n   b')
  })
  it('leaves out the line a selection ends at the very start of', () => {
    const v = withRanges('Title\nNext line', [0, 6])
    setHeading(v, 2)
    expect(text(v)).toBe('## Title\nNext line')
  })
  it('acts on the lines of every selection range', () => {
    const v = withRanges('one\ntwo\nthree', [0], [8])
    setHeading(v, 2)
    expect(text(v)).toBe('## one\ntwo\n## three')
    const w = withRanges('one\ntwo\nthree', [0], [8])
    toggleLinePrefix(w, '> ')
    expect(text(w)).toBe('> one\ntwo\n> three')
    const x = withRanges('one\ntwo\nthree', [0], [8])
    toggleLinePrefix(x, '1. ')
    expect(text(x)).toBe('1. one\ntwo\n1. three')
  })
  it('numbers lines picked one per range in order, and changes a line once', () => {
    const v = withRanges('a\nb\nc', [0], [2], [4])
    toggleLinePrefix(v, '1. ')
    expect(text(v)).toBe('1. a\n2. b\n3. c')
    const w = withRanges('one\ntwo', [0], [2])
    toggleLinePrefix(w, '- ')
    expect(text(w)).toBe('- one\ntwo')
  })
  it('numbers a nested list level by level, nesting under each number', () => {
    const v = all('- a\n  - b\n  - c\n- d')
    toggleLinePrefix(v, '1. ')
    // Three spaces under "1. ": Markdown needs the number's width for the list to nest.
    expect(text(v)).toBe('1. a\n   1. b\n   2. c\n2. d')
  })

  it('puts the cursor after the marker on an empty line, ready to type', () => {
    const commands: [(v: EditorView) => boolean, string][] = [
      [(v) => setHeading(v, 2), '## Title'],
      [(v) => toggleLinePrefix(v, '- '), '- Title'],
      [(v) => toggleLinePrefix(v, '1. '), '1. Title'],
      [(v) => toggleLinePrefix(v, '- [ ] '), '- [ ] Title'],
      [(v) => toggleLinePrefix(v, '> '), '> Title'],
    ]
    const typed = commands.map(([run]) => {
      const v = make('a\n|\nb')
      run(v)
      insertText(v, 'Title')
      return text(v)
    })
    expect(typed).toEqual(commands.map(([, line]) => `a\n${line}\nb`))
  })
  it('leaves the blank lines in a selection blank', () => {
    const v = all('- a\n\n- b')
    toggleLinePrefix(v, '1. ')
    expect(text(v)).toBe('1. a\n\n2. b')
    undo(v)
    expect(text(v)).toBe('- a\n\n- b')
    const w = all('- a\n\n- b')
    toggleLinePrefix(w, '- ')
    expect(text(w)).toBe('a\n\nb')
    const x = all('a\n\nb')
    setHeading(x, 2)
    expect(text(x)).toBe('## a\n\n## b')
  })
  it('keeps an item’s indented continuation line part of it, not an item of its own', () => {
    const v = all('- a\n  more\n- b')
    toggleLinePrefix(v, '1. ')
    expect(text(v)).toBe('1. a\n  more\n2. b')
    selectAll(v)
    toggleLinePrefix(v, '- [ ] ')
    expect(text(v)).toBe('- [ ] a\n  more\n- [ ] b')
    selectAll(v)
    toggleLinePrefix(v, '- [ ] ')
    expect(text(v)).toBe('a\n  more\nb')
  })
  it('puts a heading after a quote or list marker', () => {
    const v = make('> ## Ti|tle')
    setHeading(v, 1)
    expect(text(v)).toBe('> # Title')
    setHeading(v, 0)
    expect(text(v)).toBe('> Title')
    const w = make('- it|em')
    setHeading(w, 2)
    expect(text(w)).toBe('- ## item')
  })

  it('knows a list numbered 1) as a list', () => {
    const v = all('1) a\n2) b')
    toggleLinePrefix(v, '1. ')
    expect(text(v)).toBe('a\nb')
    const w = make('[1) a]')
    toggleInline(w, '**')
    expect(text(w)).toBe('1) **a**')
    const x = make('1) |a')
    setHeading(x, 2)
    expect(text(x)).toBe('1) ## a')
  })
  it('takes a quote off across a blank line', () => {
    const v = all('> a\n\n> b')
    toggleLinePrefix(v, '> ')
    expect(text(v)).toBe('a\n\nb')
  })

  it('switches a list from one kind to another', () => {
    const v = all('- a\n- b\n- c')
    toggleLinePrefix(v, '1. ')
    expect(text(v)).toBe('1. a\n2. b\n3. c')
    selectAll(v)
    toggleLinePrefix(v, '- [ ] ')
    expect(text(v)).toBe('- [ ] a\n- [ ] b\n- [ ] c')
    selectAll(v)
    toggleLinePrefix(v, '- ')
    expect(text(v)).toBe('- a\n- b\n- c')
  })
})

describe('blocks and inserts', () => {
  it('fences the selection as a code block on its own lines', () => {
    const v = make('x [let a = 1] y')
    insertCodeBlock(v)
    expect(text(v)).toBe('x \n```\nlet a = 1\n```\n y')
  })
  it('fences whole lines without a blank line before the closing fence', () => {
    const v = withRanges('one\ntwo\nthree', [0, 8])
    insertCodeBlock(v)
    expect(text(v)).toBe('```\none\ntwo\n```\nthree')
  })
  it('makes a link from the selection and selects the url', () => {
    const v = make('see [docs]')
    insertLink(v)
    expect(text(v)).toBe('see [docs](https://)')
    expect(selected(v)).toBe('https://')
  })
  it('makes a link from the selected text only, not the space, line break or bullet', () => {
    const v = make('see [docs \n]next')
    insertLink(v)
    expect(text(v)).toBe('see [docs](https://) \nnext')
    expect(selected(v)).toBe('https://')
    const w = make('[- docs]')
    insertLink(w)
    expect(text(w)).toBe('- [docs](https://)')
  })
  it('inserts text over the selection', () => {
    const v = make('a [b] c')
    insertText(v, 'Z')
    expect(text(v)).toBe('a Z c')
  })
})

describe('text tools', () => {
  it('changes case of the selection', () => {
    const v = make('[hello wORLD]')
    changeCase(v, 'upper')
    expect(text(v)).toBe('HELLO WORLD')
    changeCase(v, 'title')
    expect(text(v)).toBe('Hello World')
    changeCase(v, 'lower')
    expect(text(v)).toBe('hello world')
  })
  it('changes case of the word at the cursor when nothing is selected', () => {
    const v = make('one tw|o three')
    changeCase(v, 'upper')
    expect(text(v)).toBe('one TWO three')
  })
  it('sorts, dedupes and trims the whole note when nothing is selected', () => {
    const v = make('b\na\n|c\na')
    sortLines(v)
    expect(text(v)).toBe('a\na\nb\nc')
    dedupeLines(v)
    expect(text(v)).toBe('a\nb\nc')
    const w = make('  x  \n\ty\t|')
    trimLines(w)
    expect(text(w)).toBe('  x\n\ty')
  })
  it('says what the line tools did, for screen readers, nothing changed included', () => {
    const said = (v: EditorView) => v.dom.querySelector('.cm-announced')?.textContent
    const v = make('b\na\n|a')
    sortLines(v)
    expect(said(v)).toBe('Lines sorted.')
    dedupeLines(v)
    expect(said(v)).toBe('Duplicate lines removed.')
    dedupeLines(v)
    expect(said(v)).toBe('No duplicate lines.')
    trimLines(v)
    expect(said(v)).toBe('No trailing spaces.')
  })
  it('sorts only the selected lines', () => {
    const v = make('z\n[b\na]\ny')
    sortLines(v)
    expect(text(v)).toBe('z\na\nb\ny')
  })
  it('does not sort in the line a selection ends at the start of', () => {
    const v = withRanges('c\nb\na\n0', [0, 6])
    sortLines(v)
    expect(text(v)).toBe('a\nb\nc\n0')
  })
  it('keeps the note’s final newline at the end when sorting it all', () => {
    const v = withRanges('b\na\n', [0])
    sortLines(v)
    expect(text(v)).toBe('a\nb\n')
  })
  it('sorts, dedupes and trims each selection range on its own', () => {
    const v = withRanges('b\na\nx\nd\nc', [0, 3], [6, 9])
    sortLines(v)
    expect(text(v)).toBe('a\nb\nx\nc\nd')
    expect(v.state.selection.ranges.map((r) => v.state.sliceDoc(r.from, r.to))).toEqual([
      'a\nb',
      'c\nd',
    ])
    const w = withRanges('a\na\nx\nb\nb', [0, 3], [6, 9])
    dedupeLines(w)
    expect(text(w)).toBe('a\nx\nb')
    const t = withRanges('a  \nx  \nb  ', [0, 1], [8, 9])
    trimLines(t)
    expect(text(t)).toBe('a\nx  \nb')
  })
  it('sorts naturally (item2 before item10)', () => {
    const v = make('item10\nitem2|')
    sortLines(v)
    expect(text(v)).toBe('item2\nitem10')
  })
  it('keeps the cursor on its line when it trims, sorts or dedupes the whole note', () => {
    const head = (v: EditorView) => v.state.selection.main.head
    const line = (v: EditorView) => v.state.doc.lineAt(head(v)).number
    const changed: string[] = []
    const v = new EditorView({
      state: EditorState.create({
        doc: 'one  \ntwo  \nthree',
        selection: EditorSelection.cursor(10),
        extensions: [
          history(),
          EditorView.updateListener.of((u) =>
            u.changes.iterChanges((a, b) => changed.push(u.startState.sliceDoc(a, b))),
          ),
        ],
      }),
    })
    views.push(v)
    trimLines(v)
    expect(text(v)).toBe('one\ntwo\nthree')
    // Its column, as far as the line now goes; only the spaces were taken out.
    expect([line(v), head(v)]).toEqual([2, 7])
    expect(changed).toEqual(['  ', '  '])
    undo(v)
    expect(text(v)).toBe('one  \ntwo  \nthree')
    const w = withRanges('b\nc\na', [3])
    sortLines(w)
    expect(text(w)).toBe('a\nb\nc')
    expect([line(w), head(w)]).toEqual([2, 3])
    const x = withRanges('a\na\nb\nccc', [9])
    dedupeLines(x)
    expect(text(x)).toBe('a\nb\nccc')
    expect(line(x)).toBe(3)
  })
  it('changes a word once, however many cursors are in it, and leaves each where it was', () => {
    const v = withRanges('hello world', [1], [3])
    changeCase(v, 'upper')
    expect(text(v)).toBe('HELLO world')
    expect(v.state.selection.ranges.map((r) => r.head)).toEqual([1, 3])
    const w = withRanges('hello', [0, 2], [4])
    changeCase(w, 'upper')
    expect(text(w)).toBe('HELLO')
    expect(w.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 2],
      [4, 4],
    ])
  })
  it('keeps the cursor at the end of a word that gets longer (ß → SS)', () => {
    const v = withRanges('straße', [6])
    changeCase(v, 'upper')
    expect(text(v)).toBe('STRASSE')
    expect(v.state.selection.main.head).toBe(7)
  })
  it('Title Case takes a letter after a combining accent as part of the word', () => {
    // Accents typed as their own characters (NFD), as some keyboards and pastes do.
    const v = all('naïve tiếng'.normalize('NFD'))
    changeCase(v, 'title')
    expect(text(v)).toBe('Naïve Tiếng'.normalize('NFD'))
  })
  it('changes case in the browser’s language: Turkish i is İ in capitals', () => {
    const lang = vi.spyOn(navigator, 'language', 'get').mockReturnValue('tr-TR')
    const v = all('istanbul')
    changeCase(v, 'upper')
    expect(text(v)).toBe('İSTANBUL')
    changeCase(v, 'lower')
    expect(text(v)).toBe('istanbul')
    changeCase(v, 'title')
    expect(text(v)).toBe('İstanbul')
    lang.mockRestore()
  })
})

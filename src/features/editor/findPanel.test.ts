import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { foldCode, foldedRanges, forceParsing } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, renderHook, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stubMedia } from '../../../tests/media'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { phoneStore } from '../phone/phoneStore'
import { useBackToClose } from '../phone/useBackToClose'
import { markdownFold } from './markdownFold'
import { calmEditorTheme } from './theme'
import { useEditorExtensions } from './useEditorExtensions'

/** A note's editor, as the app sets it up (find included), with the find widget opened. */
function setup(
  doc = 'tabs and Tabs and more tabs',
  { select, extensions = [] }: { select?: [number, number]; extensions?: Extension } = {},
) {
  const parent = document.createElement('div')
  document.body.appendChild(parent)
  const note = renderHook(() => useEditorExtensions({ wrap: false, settings: DEFAULT_SETTINGS }))
  const view = new EditorView({
    state: EditorState.create({ doc, extensions: [note.result.current, extensions] }),
    parent,
  })
  if (select) view.dispatch({ selection: { anchor: select[0], head: select[1] } })
  // Cmd/Ctrl+F in the note (jsdom isn't a Mac).
  fireEvent.keyDown(view.contentDOM, { key: 'f', ctrlKey: true, keyCode: 70 })
  const panel = parent.querySelector('.np-find') as HTMLElement
  const find = panel.querySelector('input[aria-label="Find"]') as HTMLInputElement
  const replace = panel.querySelector('input[aria-label="Replace"]') as HTMLInputElement
  const type = (el: HTMLInputElement, v: string) => {
    el.value = v
    fireEvent.input(el)
  }
  const button = (name: string) =>
    panel.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement
  const count = () => panel.querySelector('.np-find-count')!.textContent
  const cleanup = () => {
    view.destroy()
    parent.remove()
  }
  return { view, panel, find, replace, type, button, count, cleanup }
}

describe('find panel', () => {
  it('lets Hebrew or Arabic typed into Find and Replace read from the right', () => {
    const t = setup()
    expect(t.find).toHaveAttribute('dir', 'auto')
    expect(t.replace).toHaveAttribute('dir', 'auto')
    t.cleanup()
  })

  it('opens focused and counts case-insensitive matches', () => {
    const t = setup()
    expect(document.activeElement).toBe(t.find)
    t.type(t.find, 'tabs')
    expect(t.count()).toBe('0 of 3')
    t.cleanup()
  })

  it('Enter / Shift+Enter move between matches and update "n of m"', () => {
    const t = setup()
    t.type(t.find, 'tabs')
    fireEvent.keyDown(t.find, { key: 'Enter' })
    expect(t.view.state.selection.main.from).toBe(0)
    expect(t.count()).toBe('1 of 3')
    fireEvent.keyDown(t.find, { key: 'Enter' })
    expect(t.count()).toBe('2 of 3')
    fireEvent.keyDown(t.find, { key: 'Enter', shiftKey: true })
    expect(t.count()).toBe('1 of 3')
    t.cleanup()
  })

  it('match case and whole word toggles narrow results', () => {
    const t = setup('tabs Tabs tabsy')
    t.type(t.find, 'tabs')
    expect(t.count()).toBe('0 of 3')
    const caseBtn = t.button('Match case')
    fireEvent.click(caseBtn)
    expect(caseBtn.getAttribute('aria-pressed')).toBe('true')
    expect(t.count()).toBe('0 of 2')
    fireEvent.click(t.button('Whole word'))
    expect(t.count()).toBe('0 of 1')
    t.cleanup()
  })

  it('shows no results and flags an invalid regular expression', () => {
    const t = setup()
    t.type(t.find, 'zzz')
    expect(t.count()).toBe('No results')
    fireEvent.click(t.button('Regular expression'))
    t.type(t.find, '(')
    expect(t.count()).toBe('Not a valid regular expression')
    expect(t.find.getAttribute('aria-invalid')).toBe('true')
    // Read with the field, where it's fixed; gone once it's fixed.
    expect(t.find).toHaveAccessibleDescription('Not a valid regular expression')
    t.type(t.find, '(a)')
    expect(t.find.getAttribute('aria-invalid')).toBe('false')
    expect(t.find).not.toHaveAttribute('aria-describedby')
    t.cleanup()
  })

  it('replace row is hidden until toggled; replace all works', () => {
    const t = setup('a1 a2 a3')
    expect(t.replace.closest('.np-find-row')!.hasAttribute('hidden')).toBe(true)
    fireEvent.click(t.button('Toggle replace'))
    expect(t.replace.closest('.np-find-row')!.hasAttribute('hidden')).toBe(false)
    t.type(t.find, 'a')
    t.type(t.replace, 'b')
    fireEvent.click(t.button('Replace all'))
    expect(t.view.state.doc.toString()).toBe('b1 b2 b3')
    t.cleanup()
  })

  it('Escape closes the panel and returns focus to the editor', () => {
    const t = setup()
    fireEvent.keyDown(t.find, { key: 'Escape' })
    expect(t.view.dom.querySelector('.np-find')).toBeNull()
    t.cleanup()
  })

  it('Enter that confirms Japanese or Chinese input neither jumps nor replaces', () => {
    const t = setup('a1 a2 a3')
    fireEvent.click(t.button('Toggle replace'))
    t.type(t.find, 'a')
    t.type(t.replace, 'b')
    fireEvent.keyDown(t.find, { key: 'Enter' })
    expect(t.count()).toBe('1 of 3')
    const at = t.view.state.selection.main
    for (const box of [t.find, t.replace]) {
      // Left to the input method (not prevented), which only confirms the text being typed.
      expect(fireEvent.keyDown(box, { key: 'Enter', isComposing: true })).toBe(true)
      // Safari says so with keyCode 229 instead.
      expect(fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })).toBe(true)
    }
    expect(t.view.state.doc.toString()).toBe('a1 a2 a3')
    expect(t.view.state.selection.main.eq(at)).toBe(true)
    expect(t.count()).toBe('1 of 3')
    t.cleanup()
  })
})

describe('find panel on phones', () => {
  let media: ReturnType<typeof stubMedia>
  beforeEach(async () => {
    // The last test's unmount steps back over its history entries two of jsdom's tasks later:
    // let that land, then start on an entry of no sheet's, as a fresh page load does.
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    history.replaceState(null, '')
    phoneStore.setState({ stack: [] })
  })
  afterEach(() => media?.restore())
  /** The phone layout's Back handling, on the app's own page with another before it. */
  const phone = () => {
    media = stubMedia({ phone: true })
    renderHook(() => useBackToClose())
    history.pushState({ page: 'notes' }, '')
    return history.length
  }
  /** Press Back and wait for the browser's popstate (jsdom fires it a moment later) to land. */
  const back = async () =>
    act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })

  it('Back closes Find, not the app', async () => {
    const start = phone()
    const t = setup()
    expect(phoneStore.getState().stack).toHaveLength(1)
    expect(history.length).toBe(start + 1)
    await back()
    expect(t.view.dom.querySelector('.np-find')).toBeNull()
    expect(phoneStore.getState().stack).toEqual([])
    expect(history.state).toEqual({ page: 'notes' })
    t.cleanup()
  })

  it('Escape takes Find off the Back stack again', async () => {
    phone()
    const t = setup()
    expect(phoneStore.getState().stack).toHaveLength(1)
    fireEvent.keyDown(t.find, { key: 'Escape' })
    expect(t.view.dom.querySelector('.np-find')).toBeNull()
    expect(phoneStore.getState().stack).toEqual([])
    await waitFor(() => expect(history.state).toEqual({ page: 'notes' }))
    t.cleanup()
  })
})

describe('find panel: the note’s find keys', () => {
  it('Cmd/Ctrl+F in the Find box selects its text, and the browser’s find bar stays shut', () => {
    const t = setup()
    t.type(t.find, 'tabs')
    t.find.setSelectionRange(4, 4)
    expect(fireEvent.keyDown(t.find, { key: 'f', ctrlKey: true, keyCode: 70 })).toBe(false)
    expect(document.activeElement).toBe(t.find)
    expect([t.find.selectionStart, t.find.selectionEnd]).toEqual([0, 4])
    t.cleanup()
  })

  it('Cmd/Ctrl+G and F3 go to the next match, with Shift to the previous one', () => {
    const t = setup()
    t.type(t.find, 'tabs')
    expect(fireEvent.keyDown(t.find, { key: 'g', ctrlKey: true, keyCode: 71 })).toBe(false)
    expect(t.count()).toBe('1 of 3')
    expect(fireEvent.keyDown(t.find, { key: 'F3', keyCode: 114 })).toBe(false)
    expect(t.count()).toBe('2 of 3')
    fireEvent.keyDown(t.find, { key: 'F3', keyCode: 114, shiftKey: true })
    expect(t.count()).toBe('1 of 3')
    fireEvent.keyDown(t.find, { key: 'G', ctrlKey: true, shiftKey: true, keyCode: 71 })
    expect(t.count()).toBe('3 of 3')
    // Focus stays in Find, ready for more.
    expect(document.activeElement).toBe(t.find)
    t.cleanup()
  })
})

describe('find panel: long notes', () => {
  /** The quickest of three tries, in ms: a busy machine can stall any one of them. */
  const quickest = (run: (i: number) => void) => {
    let best = Infinity
    for (let i = 0; i < 3; i++) {
      const start = performance.now()
      run(i)
      best = Math.min(best, performance.now() - start)
    }
    return best
  }

  it('a cursor move and a Find keystroke stay quick in a 2-million-character note', () => {
    // One "needle" at the very end: counting has to read all of it.
    const t = setup('just some words in a long note\n'.repeat(64_600) + 'needle')
    t.type(t.find, 'nee')
    // Generous bounds for slow machines: each took about half a second.
    expect(quickest((i) => t.view.dispatch({ selection: { anchor: 1000 + i } }))).toBeLessThan(50)
    expect(quickest((i) => t.type(t.find, ['need', 'needl', 'needle'][i]))).toBeLessThan(50)
    t.cleanup()
  })

  it('a long note is counted over several turns, every match included', async () => {
    // A "yx" every 100 characters, some running from one stretch that's read into the next.
    const t = setup(('x'.repeat(99) + 'y').repeat(4_000))
    t.type(t.find, 'yx')
    await waitFor(() => expect(t.count()).toBe('0 of 3999'))
    fireEvent.keyDown(t.find, { key: 'Enter', shiftKey: true })
    expect(t.count()).toBe('3999 of 3999')
    t.cleanup()
  })
})

describe('find panel: collapsed sections', () => {
  it('a match at the very end of a collapsed section opens it', () => {
    const doc = '# One\nintro\n## Two\nbody\n# Three'
    const t = setup(doc, { extensions: [markdown({ base: markdownLanguage }), markdownFold] })
    forceParsing(t.view, doc.length, 1000)
    // "# One" collapsed: its section runs to the end of "body".
    foldCode(t.view)
    expect(foldedRanges(t.view.state).size).toBe(1)
    t.type(t.find, 'body')
    fireEvent.keyDown(t.find, { key: 'Enter' })
    expect(t.count()).toBe('1 of 1')
    expect(foldedRanges(t.view.state).size).toBe(0)
    // Going back to it (Shift+Enter) opens it again too.
    t.view.dispatch({ selection: { anchor: 0 } })
    foldCode(t.view)
    fireEvent.keyDown(t.find, { key: 'Enter', shiftKey: true })
    expect(t.count()).toBe('1 of 1')
    expect(foldedRanges(t.view.state).size).toBe(0)
    t.cleanup()
  })
})

describe('find panel: narrow notes', () => {
  /** The first rule for exactly `selector` in index.css (the test setup leaves CSS out). */
  const cssRule = (selector: string) => {
    const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
    const start = css.indexOf(`${selector} {`)
    return css.slice(start, css.indexOf('}', start) + 1)
  }

  it('never reaches past its own note’s left edge, and wraps when the note is narrow', () => {
    const t = setup('text', { extensions: calmEditorTheme })
    // Its box spans the note, less 8px on the left and 18px on the right.
    const box = getComputedStyle(t.view.dom.querySelector('.cm-panels-top')!)
    expect([box.position, box.left, box.right]).toEqual(['absolute', '8px', '18px'])
    // Clicks beside the widget still reach the text under that box.
    expect(box.pointerEvents).toBe('none')
    // The widget's layout follows the box's width, not the window's.
    expect(box.getPropertyValue('container-type')).toBe('inline-size')
    const style = document.createElement('style')
    style.textContent = cssRule('.np-find')
    document.head.append(style)
    const widget = getComputedStyle(t.panel)
    expect([widget.maxWidth, widget.marginLeft, widget.pointerEvents]).toEqual([
      '100%',
      'auto',
      'auto',
    ])
    style.remove()
    // In a narrow note the count and buttons go under the fields (as on phones).
    const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
    expect(css).toMatch(
      /@container \(max-width: \d+px\) \{[^@]*\.np-find-row \{\s*flex-wrap: wrap;/,
    )
    t.cleanup()
  })
})

describe('find panel: backslashes', () => {
  it('Find looks for C:\\temp as typed (Regular expression off)', () => {
    const t = setup('saved in C:\\temp today')
    t.type(t.find, 'C:\\temp')
    expect(t.count()).toBe('0 of 1')
    t.cleanup()
  })

  it('Cmd/Ctrl+F on a selected \\n looks for those two characters, not line breaks', () => {
    const doc = 'print("a\\n")\nnext line'
    const at = doc.indexOf('\\n')
    const t = setup(doc, { select: [at, at + 2] })
    expect(t.find.value).toBe('\\n')
    expect(t.count()).toBe('1 of 1')
    t.cleanup()
  })

  it('Replace puts in C:\\temp as typed, not a Tab', () => {
    const t = setup('path: X')
    fireEvent.click(t.button('Toggle replace'))
    t.type(t.find, 'X')
    t.type(t.replace, 'C:\\temp')
    fireEvent.click(t.button('Replace all'))
    expect(t.view.state.doc.toString()).toBe('path: C:\\temp')
    t.cleanup()
  })

  it('with Regular expression on, \\n and \\t still mean a line break and a Tab', () => {
    const t = setup('a\nb')
    fireEvent.click(t.button('Regular expression'))
    fireEvent.click(t.button('Toggle replace'))
    t.type(t.find, 'a\\nb')
    expect(t.count()).toBe('0 of 1')
    t.type(t.replace, 'a\\tb')
    fireEvent.click(t.button('Replace all'))
    expect(t.view.state.doc.toString()).toBe('a\tb')
    t.cleanup()
  })

  it('Cmd/Ctrl+F on a selection over two lines keeps what Find had (it holds one line)', () => {
    const t = setup('one\ntwo one\ntwo')
    t.type(t.find, 'two')
    fireEvent.keyDown(t.find, { key: 'Escape' })
    t.view.dispatch({ selection: { anchor: 0, head: 7 } })
    fireEvent.keyDown(t.view.contentDOM, { key: 'f', ctrlKey: true, keyCode: 70 })
    const find = t.view.dom.querySelector('input[aria-label="Find"]') as HTMLInputElement
    expect(find.value).toBe('two')
    expect(t.view.dom.querySelector('.np-find-count')!.textContent).toBe('0 of 2')
    t.cleanup()
  })
})

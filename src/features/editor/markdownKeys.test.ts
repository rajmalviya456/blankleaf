import { defaultKeymap, history, redo, undo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { forceParsing } from '@codemirror/language'
import { EditorSelection, EditorState, StateEffect } from '@codemirror/state'
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { digitShortcut, MARKDOWN_SHORTCUTS, markdownKeys, shortcutText } from './markdownKeys'

let view: EditorView | null = null
afterEach(() => view?.destroy())

function editor(doc: string, from: number, to = from) {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.range(from, to),
      // As in a note: task lists, undo, and CodeMirror's own keys under ours.
      extensions: [
        history(),
        markdown({ base: markdownLanguage }),
        markdownKeys,
        keymap.of(defaultKeymap),
      ],
    }),
    parent: document.body,
  })
  forceParsing(view, doc.length, 1000)
  return view
}

/** Press Mod+key (jsdom is not a Mac, so Mod is Ctrl). */
function press(v: EditorView, key: string, mods: { shift?: boolean; alt?: boolean } = {}) {
  const named = key.length > 1
  const code = named ? key : /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`
  const keyCode =
    key === 'Enter' ? 13 : /^\d$/.test(key) ? 48 + Number(key) : key.toUpperCase().charCodeAt(0)
  const e = new KeyboardEvent('keydown', {
    key,
    code,
    keyCode,
    ctrlKey: true,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
  } as KeyboardEventInit)
  // jsdom has no keyCode in the init dictionary.
  Object.defineProperty(e, 'keyCode', { value: keyCode })
  return runScopeHandlers(v, e, 'editor')
}

describe('Markdown shortcuts', () => {
  it('Mod-B bolds the selection, and again takes it off', () => {
    const v = editor('say hello now', 4, 9)
    const mod = MARKDOWN_SHORTCUTS.find((s) => s.label === 'Bold')!.key
    expect(mod).toBe('Mod-b')
    expect(runKey(v, mod)).toBe(true)
    expect(v.state.doc.toString()).toBe('say **hello** now')
    runKey(v, mod)
    expect(v.state.doc.toString()).toBe('say hello now')
  })

  it('italic, strikethrough, code and link', () => {
    const v = editor('x', 0, 1)
    runKey(v, 'Mod-i')
    expect(v.state.doc.toString()).toBe('_x_')
    v.dispatch({ changes: { from: 0, to: 3, insert: 'x' }, selection: { anchor: 0, head: 1 } })
    runKey(v, 'Mod-Shift-x')
    expect(v.state.doc.toString()).toBe('~~x~~')
    v.dispatch({ changes: { from: 0, to: 5, insert: 'x' }, selection: { anchor: 0, head: 1 } })
    runKey(v, 'Mod-e')
    expect(v.state.doc.toString()).toBe('`x`')
    v.dispatch({ changes: { from: 0, to: 3, insert: 'x' }, selection: { anchor: 0, head: 1 } })
    runKey(v, 'Mod-Shift-k')
    expect(v.state.doc.toString()).toBe('[x](https://)')
  })

  it('headings and lists act on the cursor line', () => {
    const v = editor('Title\nitem', 2)
    runKey(v, 'Mod-Alt-2')
    expect(v.state.doc.line(1).text).toBe('## Title')
    runKey(v, 'Mod-Alt-0')
    expect(v.state.doc.line(1).text).toBe('Title')
    v.dispatch({ selection: { anchor: v.state.doc.length } })
    runKey(v, 'Mod-Shift-9')
    expect(v.state.doc.line(2).text).toBe('- [ ] item')
    runKey(v, 'Mod-Shift-8')
    expect(v.state.doc.line(2).text).toBe('- item')
    runKey(v, 'Mod-Shift-7')
    expect(v.state.doc.line(2).text).toBe('1. item')
  })

  it('a real Ctrl/⌘+B key press reaches the binding', () => {
    const v = editor('hi', 0, 2)
    expect(press(v, 'b')).toBe(true)
    expect(v.state.doc.toString()).toBe('**hi**')
  })

  it('every shortcut has a label for the shortcuts sheet', () => {
    expect(MARKDOWN_SHORTCUTS.length).toBeGreaterThanOrEqual(12)
    for (const s of MARKDOWN_SHORTCUTS) expect(s.label).toBeTruthy()
  })
})

describe('the digit keys on other keyboard layouts', () => {
  /** A key press as the browser sends it to the note's text (jsdom is not a Mac). */
  function keyDown(v: EditorView, init: KeyboardEventInit & { keyCode: number }) {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    // jsdom has no keyCode in the init dictionary.
    Object.defineProperty(e, 'keyCode', { value: init.keyCode })
    v.contentDOM.dispatchEvent(e)
    return e
  }

  it('Ctrl+Shift+7 makes a numbered list where Shift+7 types "/" (German), not a comment', () => {
    const v = editor('milk', 2)
    const e = keyDown(v, { key: '/', code: 'Digit7', keyCode: 55, ctrlKey: true, shiftKey: true })
    expect(v.state.doc.toString()).toBe('1. milk')
    expect(e.defaultPrevented).toBe(true)
  })

  it('go by the key’s place, with ⌘ on a Mac', () => {
    const at = (init: KeyboardEventInit, mac = false) =>
      digitShortcut(new KeyboardEvent('keydown', init), mac)?.label
    expect(at({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true })).toBe('Numbered list')
    expect(at({ key: '(', code: 'Digit8', ctrlKey: true, shiftKey: true })).toBe('Bulleted list')
    expect(at({ key: '/', code: 'Digit7', metaKey: true, shiftKey: true }, true)).toBe(
      'Numbered list',
    )
    // Option types ™ on the 2 key, but with ⌘ it's the heading.
    expect(at({ key: '™', code: 'Digit2', metaKey: true, altKey: true }, true)).toBe('Heading 2')
    expect(at({ key: '2', code: 'Digit2', ctrlKey: true, altKey: true })).toBe('Heading 2')
  })

  it('leave what Ctrl+Alt types as AltGr to the typing (German ², }, French ~)', () => {
    const at = (init: KeyboardEventInit) =>
      digitShortcut(new KeyboardEvent('keydown', init), false)?.label
    expect(at({ key: '²', code: 'Digit2', ctrlKey: true, altKey: true })).toBeUndefined()
    expect(at({ key: '}', code: 'Digit0', ctrlKey: true, altKey: true })).toBeUndefined()
    expect(at({ key: 'Dead', code: 'Digit2', ctrlKey: true, altKey: true })).toBeUndefined()
    // Nor anything without its modifiers: Ctrl+7, ⌘⇧7 away from a Mac.
    expect(at({ key: '7', code: 'Digit7', ctrlKey: true })).toBeUndefined()
    expect(at({ key: '/', code: 'Digit7', metaKey: true, shiftKey: true })).toBeUndefined()
  })
})

describe('Mod-Enter ticks tasks', () => {
  it('leaves the tasks of a read-only note as they are, by key or run from elsewhere', () => {
    const v = editor('- [ ] milk', 8)
    v.dispatch({ effects: StateEffect.appendConfig.of(EditorState.readOnly.of(true)) })
    press(v, 'Enter')
    // The command itself, as the toolbar or palette runs it.
    expect(runKey(v, 'Mod-Enter')).toBe(false)
    expect(v.state.doc.toString()).toBe('- [ ] milk')
  })

  it('ticks the task on the cursor’s line, and again unticks it, one undo step each', () => {
    const v = editor('- [ ] milk\n- [ ] eggs', 8)
    expect(press(v, 'Enter')).toBe(true)
    expect(v.state.doc.toString()).toBe('- [x] milk\n- [ ] eggs')
    expect(v.state.selection.main.head).toBe(8)
    press(v, 'Enter')
    expect(v.state.doc.toString()).toBe('- [ ] milk\n- [ ] eggs')
    undo(v)
    expect(v.state.doc.toString()).toBe('- [x] milk\n- [ ] eggs')
  })

  it('ticks every task the selection covers in one undo step, or unticks them when all are done', () => {
    const doc = '- [ ] a\n- [x] b\n- plain\n1. [ ] c'
    const v = editor(doc, 0, doc.length)
    press(v, 'Enter')
    expect(v.state.doc.toString()).toBe('- [x] a\n- [x] b\n- plain\n1. [x] c')
    undo(v)
    expect(v.state.doc.toString()).toBe(doc)
    redo(v)
    press(v, 'Enter')
    expect(v.state.doc.toString()).toBe(doc.replace('[x]', '[ ]'))
    // A selection that ends at the very start of a line leaves that line out.
    v.dispatch({ selection: { anchor: 0, head: v.state.doc.line(2).from } })
    press(v, 'Enter')
    expect(v.state.doc.toString()).toBe('- [x] a\n- [ ] b\n- plain\n1. [ ] c')
  })

  it('anywhere else, Mod-Enter still adds a line below as usual', () => {
    const v = editor('plain\n- [ ] milk', 2)
    expect(press(v, 'Enter')).toBe(true)
    expect(v.state.doc.toString()).toBe('plain\n\n- [ ] milk')
    v.destroy()
    // In a code block, `- [ ]` is just text.
    const w = editor('```\n- [ ] x\n```', 6)
    press(w, 'Enter')
    expect(w.state.doc.line(2).text).toBe('- [ ] x')
    expect(w.state.doc.lines).toBe(4)
  })

  it('is on the shortcuts sheet as Ctrl+Enter (⌘Enter on a Mac)', () => {
    expect(shortcutText('Mod-Enter', false)).toBe('Ctrl+Enter')
    expect(shortcutText('Mod-Enter', true)).toBe('⌘Enter')
    const s = MARKDOWN_SHORTCUTS.find((x) => x.key === 'Mod-Enter')
    expect(s?.label).toBe('Tick or untick a task')
  })
})

function runKey(v: EditorView, key: string): boolean {
  const s = MARKDOWN_SHORTCUTS.find((x) => x.key === key)
  if (!s) throw new Error(`no binding ${key}`)
  return s.run(v)
}

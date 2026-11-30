import { foldedRanges } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { whenParsed } from '../../tests/editor'
import { COMMANDS } from '../commands/registry'
import { ShortcutsSheet } from '../features/help/ShortcutsSheet'
import { formatShortcut } from '../lib/shortcuts'
import { createAppStore, initStore } from '../store/store'
import { App } from './App'

vi.mock('../lib/platform', () => ({ platform: () => 'mac' }))

/** Two tabs; the second, open, is a Markdown note with two sections. */
function setup() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const first = s().newNote()
  s().updateContent(first, 'other note')
  const id = s().newNote()
  s().updateContent(id, '# One\ntext\n# Two\nmore')
  s().setLanguage(id, 'markdown')
  s().setActive(id)
  render(<App />)
  return { s, id, first }
}

describe('tabs and sections on a Mac', () => {
  it('⌃⌥[ and ⌃⌥] collapse and open every section, and the tab stays as it is', async () => {
    const { s, id } = setup()
    const content = document.querySelector('main .cm-content') as HTMLElement
    const view = EditorView.findFromDOM(content)!
    await whenParsed(view, 'markdown')
    const press = (key: '[' | ']') =>
      act(
        () =>
          void fireEvent.keyDown(content, {
            key,
            code: key === '[' ? 'BracketLeft' : 'BracketRight',
            keyCode: key === '[' ? 219 : 221,
            ctrlKey: true,
            altKey: true,
          }),
      )
    press('[')
    expect(foldedRanges(view.state).size).toBe(2)
    expect(s().session.activeTabId).toBe(id)
    press(']')
    expect(foldedRanges(view.state).size).toBe(0)
    expect(s().session.activeTabId).toBe(id)
  })

  it('⌃⌥Tab and ⌃⌥⇧Tab go to the next and the previous tab', () => {
    const { s, id, first } = setup()
    const tab = { key: 'Tab', code: 'Tab', ctrlKey: true, altKey: true }
    act(() => void fireEvent.keyDown(window, tab))
    expect(s().session.activeTabId).toBe(first)
    act(() => void fireEvent.keyDown(window, { ...tab, shiftKey: true }))
    expect(s().session.activeTabId).toBe(id)
  })

  it('the shortcuts sheet gives each key one meaning', async () => {
    const store = initStore(createAppStore())
    render(<ShortcutsSheet />)
    act(() => store.getState().setUi({ shortcutsOpen: true }))
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    const keys = (el: HTMLElement) => [...el.querySelectorAll('kbd')].map((k) => k.textContent)
    const editor = [
      ...keys(within(sheet).getByRole('region', { name: 'In the editor' })),
      ...keys(within(sheet).getByRole('region', { name: 'Formatting in Markdown notes' })),
    ]
    const commands = keys(sheet).slice(0, keys(sheet).length - editor.length)
    expect(commands).toContain('⌃⌥Tab')
    expect(new Set(commands).size).toBe(commands.length)
    // Only the keys the sheet says are the editor's in a code or Markdown note (⌘/, ⌘B).
    const yielding = COMMANDS.flatMap((c) =>
      c.shortcuts.filter((k) => k.yieldsToCode || k.yieldsToMarkdown),
    ).map((k) => formatShortcut(k, 'mac'))
    expect(commands.filter((k) => editor.includes(k)).sort()).toEqual(yielding.sort())
  })
})

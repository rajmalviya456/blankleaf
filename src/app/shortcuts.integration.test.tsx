import { language } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { COMMANDS, commandEnabled } from '../commands/registry'
import * as saveFile from '../features/backup/saveFile'
import { toastStore } from '../ui/toast'
import { symbolStore } from '../features/symbols/symbolStore'
import { createAppStore, getStore, initStore } from '../store/store'
import { whenParsed } from '../../tests/editor'
import { App } from './App'

// jsdom reports a non-Mac platform: mod = Ctrl, Mod2 = Alt.
function setup() {
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, 'first note')
  render(<App />)
  return { id, s: () => store.getState(), user: userEvent.setup() }
}
const press = (code: string, mods: Partial<KeyboardEvent> = {}) =>
  act(() => void fireEvent.keyDown(window, { code, key: code, ...mods }))

describe('global shortcuts', () => {
  it('Ctrl+P never falls through to the browser’s print of the whole page', async () => {
    const { s, id } = setup()
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    // Printing is off for a locked note; the browser's own print would show it unlocked.
    let allowed = true
    act(() => void (allowed = fireEvent.keyDown(window, { code: 'KeyP', key: 'p', ctrlKey: true })))
    expect(allowed).toBe(false)
    press('Comma', { ctrlKey: true })
    await screen.findByRole('dialog', { name: 'Settings' })
    act(() => void (allowed = fireEvent.keyDown(window, { code: 'KeyP', key: 'p', ctrlKey: true })))
    expect(allowed).toBe(false)
  })

  it('Ctrl+S saves the note as a file, instead of the browser saving the page', async () => {
    setup()
    const save = vi
      .spyOn(saveFile, 'saveTextFile')
      .mockResolvedValue({ outcome: 'saved', name: 'first note.txt' })
    let allowed = true
    act(() => void (allowed = fireEvent.keyDown(window, { code: 'KeyS', key: 's', ctrlKey: true })))
    expect(allowed).toBe(false)
    expect(save).toHaveBeenCalledWith('first note.txt', 'text/plain;charset=utf-8', 'first note')
    await waitFor(() =>
      expect(toastStore.getState().toasts.at(-1)?.msg).toBe('Saved “first note.txt”'),
    )
    save.mockRestore()
  })

  it('Ctrl+S on a locked note is kept from the browser too, and says why nothing was saved', () => {
    const { s, id } = setup()
    const save = vi.spyOn(saveFile, 'saveTextFile')
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    let allowed = true
    act(() => void (allowed = fireEvent.keyDown(window, { code: 'KeyS', key: 's', ctrlKey: true })))
    expect(allowed).toBe(false)
    expect(save).not.toHaveBeenCalled()
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/locked/i)
    save.mockRestore()
  })

  it('Alt+N creates a note and Alt+W closes it', () => {
    const { s } = setup()
    press('KeyN', { altKey: true })
    expect(s().session.openTabIds).toHaveLength(2)
    press('KeyW', { altKey: true })
    expect(s().session.openTabIds).toHaveLength(1)
  })

  it('note shortcuts do nothing while a dialog is open', async () => {
    const { s, id } = setup()
    press('Comma', { ctrlKey: true })
    await screen.findByRole('dialog', { name: 'Settings' })
    press('KeyN', { altKey: true })
    expect(s().session.openTabIds).toHaveLength(1)
    press('KeyW', { altKey: true })
    expect(s().session.openTabIds).toHaveLength(1)
    expect(s().notes[id]).toBeDefined()
  })

  it('searching or showing Trash from zen leaves zen so the sidebar shows', () => {
    const { s } = setup()
    act(() => s().toggleZen())
    press('KeyF', { ctrlKey: true, shiftKey: true })
    expect(s().session.zen).toBe(false)
    expect(s().session.sidebar).toEqual({ open: true, panel: 'search' })
    act(() => s().toggleZen())
    const trash = COMMANDS.find((c) => c.id === 'view.trash')!
    act(() => trash.run({ store: getStore() }))
    expect(s().session.zen).toBe(false)
    expect(s().session.sidebar).toEqual({ open: true, panel: 'trash' })
  })

  it('Ctrl+B in a Markdown note bolds instead of toggling the sidebar', async () => {
    const { s, id } = setup()
    act(() => s().setLanguage(id, 'markdown'))
    const content = document.querySelector('.cm-content') as HTMLElement
    const view = EditorView.findFromDOM(content)!
    await whenParsed(view, 'markdown')
    act(() => view.dispatch({ selection: { anchor: 0, head: 5 } }))
    act(
      () => void fireEvent.keyDown(content, { code: 'KeyB', key: 'b', keyCode: 66, ctrlKey: true }),
    )
    expect(s().session.sidebar.open).toBe(false)
    expect(view.state.doc.toString()).toBe('**first** note')
  })

  it('Ctrl+B in a Markdown note’s find box still toggles the sidebar', async () => {
    const { s, id } = setup()
    act(() => s().setLanguage(id, 'markdown'))
    const content = document.querySelector('.cm-content') as HTMLElement
    const view = EditorView.findFromDOM(content)!
    await waitFor(() => expect(view.state.facet(language)?.name).toBe('markdown'))
    const box = document.createElement('input')
    view.dom.appendChild(box)
    act(() => void fireEvent.keyDown(box, { code: 'KeyB', key: 'b', keyCode: 66, ctrlKey: true }))
    expect(s().session.sidebar.open).toBe(true)
  })

  it('Ctrl+B typed in a plain note still toggles the sidebar', () => {
    const { s } = setup()
    const content = document.querySelector('.cm-content') as HTMLElement
    act(
      () => void fireEvent.keyDown(content, { code: 'KeyB', key: 'b', keyCode: 66, ctrlKey: true }),
    )
    expect(s().session.sidebar.open).toBe(true)
  })

  it('AltGr (Ctrl+Alt) does nothing', () => {
    const { s } = setup()
    press('KeyN', { altKey: true, ctrlKey: true })
    expect(s().session.openTabIds).toHaveLength(1)
  })

  it('Ctrl+B toggles the sidebar and Ctrl+Shift+F opens search', () => {
    const { s } = setup()
    press('KeyB', { ctrlKey: true })
    expect(s().session.sidebar.open).toBe(true)
    press('KeyF', { ctrlKey: true, shiftKey: true })
    expect(s().session.sidebar).toEqual({ open: true, panel: 'search' })
  })

  it('F2 starts renaming the active tab', async () => {
    setup()
    press('F2')
    expect(await screen.findByRole('textbox', { name: /rename/i })).toBeInTheDocument()
  })

  it('Ctrl+, opens settings', async () => {
    setup()
    press('Comma', { ctrlKey: true })
    expect(await screen.findByRole('dialog', { name: /settings/i })).toBeInTheDocument()
  })

  it('closing a pinned tab in zen mode asks to unpin right away', async () => {
    const { s, id } = setup()
    act(() => s().togglePin(id))
    act(() => s().toggleZen())
    press('KeyW', { altKey: true })
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/unpin/i)
  })

  it('F2 in zen mode leaves zen so the rename box can show', async () => {
    const { s, id } = setup()
    act(() => s().toggleZen())
    press('F2')
    expect(s().session.zen).toBe(false)
    expect(await screen.findByRole('textbox', { name: /rename/i })).toBeInTheDocument()
    expect(s().ui.renamingId).toBe(id)
  })

  it('Insert symbol is only offered where the toolbar that holds it is showing', () => {
    const { s } = setup()
    const symbol = COMMANDS.find((c) => c.id === 'edit.symbol')!
    expect(commandEnabled(symbol, s())).toBe(true)
    act(() => s().updateSettings({ showToolbar: false }))
    expect(commandEnabled(symbol, s())).toBe(false)
    act(() => s().updateSettings({ showToolbar: true }))
    act(() => s().toggleZen())
    // In zen the toolbar comes back with it: the command leaves zen first.
    expect(commandEnabled(symbol, s())).toBe(true)
    act(() => symbol.run({ store: getStore() }))
    expect(s().session.zen).toBe(false)
    act(() => symbolStore.getState().setOpen(false))
  })

  it('closing a pinned tab by shortcut asks to unpin', async () => {
    const { s, id } = setup()
    act(() => s().togglePin(id))
    press('KeyW', { altKey: true })
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/unpin/i)
  })
})

describe('Ctrl+/', () => {
  it('opens the shortcuts list from outside the editor', async () => {
    setup()
    press('Slash', { ctrlKey: true, key: '/' })
    expect(await screen.findByRole('dialog', { name: /shortcuts/i })).toBeInTheDocument()
  })

  it('toggles a comment inside a code note instead', async () => {
    const { s, id } = setup()
    act(() => {
      s().updateContent(id, 'let x = 1')
      s().setLanguage(id, 'javascript')
    })
    const editor = await screen.findByRole('textbox', { name: 'Note text' })
    await vi.waitFor(() =>
      expect(document.querySelector('.cm-line .tok-keyword, .cm-line span')).not.toBeNull(),
    )
    act(() => void fireEvent.keyDown(editor, { code: 'Slash', key: '/', ctrlKey: true }))
    expect(screen.queryByRole('dialog', { name: /shortcuts/i })).toBeNull()
    expect(s().notes[id].content).toBe('// let x = 1')
  })
})

describe('zen mode', () => {
  it('Ctrl+. hides the chrome and Escape brings it back', () => {
    const { s } = setup()
    press('Period', { ctrlKey: true })
    expect(s().session.zen).toBe(true)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('contentinfo', { name: /status bar/i })).toBeNull()
    expect(screen.getByText(/to exit zen/i)).toBeInTheDocument()
    act(() => void fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' }))
    expect(s().session.zen).toBe(false)
    expect(screen.getByRole('tablist')).toBeInTheDocument()
  })
})

describe('command palette', () => {
  it('⌘K opens palette; typing "zen" and Enter toggles zen', async () => {
    const { s, user } = setup()
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    await user.type(within(dialog).getByRole('combobox'), 'zen')
    await user.keyboard('{Enter}')
    expect(s().session.zen).toBe(true)
    expect(screen.queryByRole('dialog', { name: /command palette/i })).toBeNull()
  })

  it('ranks a command whose words match ahead of loose matches', async () => {
    const { user } = setup()
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    await user.type(within(dialog).getByRole('combobox'), 'spell')
    expect(within(dialog).getAllByRole('option')[0]).toHaveTextContent('Toggle spell check')
  })

  it('typing a note title lists it and Enter opens it', async () => {
    const { s, user } = setup()
    const other = s().newNote()
    act(() => s().updateContent(other, 'grocery list'))
    act(() => s().closeTab(other))
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    await user.type(within(dialog).getByRole('combobox'), 'grocery')
    expect(within(dialog).getByRole('option', { name: /grocery list/i })).toBeInTheDocument()
    await user.keyboard('{Enter}')
    expect(s().session.activeTabId).toBe(other)
  })

  it('shows shortcuts next to commands', async () => {
    setup()
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    expect(within(dialog).getByRole('option', { name: /new note/i })).toHaveTextContent('Alt+N')
  })

  it('Change format… lists formats and applies one', async () => {
    const { s, id, user } = setup()
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    await user.type(within(dialog).getByRole('combobox'), 'change format')
    await user.keyboard('{Enter}')
    await user.type(within(dialog).getByRole('combobox'), 'python')
    await user.keyboard('{Enter}')
    expect(s().notes[id].language).toBe('python')
  })

  it('Ctrl+/ opens the shortcuts sheet', async () => {
    setup()
    press('Slash', { ctrlKey: true })
    const sheet = await screen.findByRole('dialog', { name: /keyboard shortcuts/i })
    expect(sheet).toHaveTextContent('Ctrl+Shift+F')
  })
})

describe('installed app shortcuts', () => {
  it('Ctrl+T is ignored in a browser tab but opens a note in the installed app', () => {
    const { s } = setup()
    press('KeyT', { ctrlKey: true })
    expect(s().session.openTabIds).toHaveLength(1)
    const mm = window.matchMedia
    window.matchMedia = ((q: string) => ({
      matches: q.includes('standalone'),
      media: q,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof mm
    press('KeyT', { ctrlKey: true })
    expect(s().session.openTabIds).toHaveLength(2)
    window.matchMedia = mm
  })
})

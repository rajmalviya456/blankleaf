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
    // Printing is off for a locked note; the browser's own print would show it unlocked. So are
    // its other print keys: Ctrl+Shift+P (⌥⌘P on a Mac) prints through the system's dialog.
    const printKeys = [
      { key: 'p' },
      { key: 'P', shiftKey: true },
      { key: 'p', altKey: true },
      { key: 'P', shiftKey: true, altKey: true },
    ]
    const tryAll = () => {
      let allowed: boolean[] = []
      act(() => {
        allowed = printKeys.map((k) =>
          fireEvent.keyDown(window, { code: 'KeyP', ctrlKey: true, ...k }),
        )
      })
      return allowed
    }
    expect(tryAll()).toEqual([false, false, false, false])
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe(
      'This note is locked. Remove the lock to print it.',
    )
    press('Comma', { ctrlKey: true })
    await screen.findByRole('dialog', { name: 'Settings' })
    expect(tryAll()).toEqual([false, false, false, false])
  })

  it('the other print keys say why nothing printed, and holding Ctrl+P never prints the page', () => {
    const { s, id } = setup()
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    let allowed = true
    act(
      () =>
        void (allowed = fireEvent.keyDown(window, {
          code: 'KeyP',
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
        })),
    )
    expect(allowed).toBe(false)
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/locked/i)
    // Held down, the key repeats: each repeat would be the browser's print of the page.
    act(
      () =>
        void (allowed = fireEvent.keyDown(window, {
          code: 'KeyP',
          key: 'p',
          ctrlKey: true,
          repeat: true,
        })),
    )
    expect(allowed).toBe(false)
  })

  it('the other print keys are left to the browser for a note that isn’t locked', () => {
    // Its print shows only the note (see features/print/browserPrint).
    setup()
    let allowed = false
    act(
      () =>
        void (allowed = fireEvent.keyDown(window, {
          code: 'KeyP',
          key: 'P',
          ctrlKey: true,
          shiftKey: true,
        })),
    )
    expect(allowed).toBe(true)
  })

  it('Ctrl+S saves the note as a file, instead of the browser saving the page', async () => {
    setup()
    const save = vi
      .spyOn(saveFile, 'saveTextFile')
      .mockResolvedValue({ outcome: 'saved', name: 'first note.txt' })
    let allowed = true
    act(() => void (allowed = fireEvent.keyDown(window, { code: 'KeyS', key: 's', ctrlKey: true })))
    expect(allowed).toBe(false)
    // The saving code loads on first use, so the file is saved a moment later.
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith('first note.txt', 'text/plain;charset=utf-8', 'first note'),
    )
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

  it('a shortcut held down runs once, and its repeats never reach the browser', () => {
    const { s } = setup()
    const save = vi.spyOn(saveFile, 'saveTextFile')
    const held = (code: string, key: string) => {
      let allowed = true
      act(
        () =>
          void (allowed = fireEvent.keyDown(window, { code, key, ctrlKey: true, repeat: true })),
      )
      return allowed
    }
    // Each repeat of Ctrl+S would be the browser's Save Page As.
    expect(held('KeyS', 's')).toBe(false)
    expect(save).not.toHaveBeenCalled()
    // Firefox's own Ctrl+B (bookmarks) and Ctrl+K (web search).
    press('KeyB', { ctrlKey: true, key: 'b' })
    expect(s().session.sidebar.open).toBe(true)
    expect(held('KeyB', 'b')).toBe(false)
    expect(s().session.sidebar.open).toBe(true)
    press('KeyK', { ctrlKey: true, key: 'k' })
    expect(s().ui.paletteOpen).toBe(true)
    expect(held('KeyK', 'k')).toBe(false)
    expect(s().ui.paletteOpen).toBe(true)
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

  it('Ctrl+Shift+7 in a Markdown note makes a numbered list where Shift+7 types "/"', async () => {
    const { s, id } = setup()
    act(() => {
      s().updateContent(id, 'milk')
      s().setLanguage(id, 'markdown')
    })
    const content = document.querySelector('.cm-content') as HTMLElement
    const view = EditorView.findFromDOM(content)!
    await whenParsed(view, 'markdown')
    act(
      () =>
        void fireEvent.keyDown(content, {
          key: '/',
          code: 'Digit7',
          keyCode: 55,
          ctrlKey: true,
          shiftKey: true,
        }),
    )
    expect(view.state.doc.toString()).toBe('1. milk')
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

  it('an Escape that only cancels Japanese or Chinese input in the note stays in zen', () => {
    const { s } = setup()
    press('Period', { ctrlKey: true })
    const content = document.querySelector('.cm-content') as HTMLElement
    act(() => void fireEvent.keyDown(content, { key: 'Escape', isComposing: true }))
    // Safari says so with keyCode 229 instead.
    act(() => void fireEvent.keyDown(content, { key: 'Escape', keyCode: 229 }))
    expect(s().session.zen).toBe(true)
    act(() => void fireEvent.keyDown(content, { key: 'Escape' }))
    expect(s().session.zen).toBe(false)
  })
})

describe('focus, when zen mode or the outline hides what had it', () => {
  const note = () => document.querySelector('main .cm-content')

  it('Ctrl+. on a tab puts the cursor back in the note', async () => {
    setup()
    const tab = screen.getAllByRole('tab')[0]
    act(() => tab.focus())
    act(() => void fireEvent.keyDown(tab, { code: 'Period', key: '.', ctrlKey: true }))
    expect(screen.queryByRole('tablist')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(note()))
  })

  it('so does Alt+Z in the search box', async () => {
    const { s } = setup()
    act(() => s().setSidebar({ open: true, panel: 'search' }))
    const box = await screen.findByRole('searchbox', { name: 'Search all notes' })
    act(() => box.focus())
    act(() => void fireEvent.keyDown(box, { code: 'KeyZ', key: 'z', altKey: true }))
    expect(s().session.zen).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(note()))
  })

  it('chosen in the palette, the palette hands focus back (on a touch screen, not to the note)', async () => {
    // jsdom has no mouse: the note would raise the on-screen keyboard there.
    const { s, user } = setup()
    const tab = screen.getAllByRole('tab')[0]
    act(() => tab.focus())
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    await user.type(within(dialog).getByRole('combobox'), 'zen')
    await user.keyboard('{Enter}')
    expect(s().session.zen).toBe(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await act(() => new Promise((r) => setTimeout(r, 30)))
    expect(document.activeElement).not.toBe(note())
  })

  it('and Alt+O on a heading in the outline', async () => {
    const { s, id } = setup()
    act(() => {
      s().updateContent(id, '# Plan\n\nintro\n\n## Week one\n\nwork')
      s().setLanguage(id, 'markdown')
      s().updateSettings({ showOutline: true })
    })
    const heading = await screen.findByRole('button', { name: 'Week one' })
    act(() => heading.focus())
    act(() => void fireEvent.keyDown(heading, { code: 'KeyO', key: 'o', altKey: true }))
    expect(screen.queryByRole('navigation', { name: 'Outline' })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(note()))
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

  it('an Escape that only cancels Japanese or Chinese input keeps the palette and its text', async () => {
    const { user } = setup()
    press('KeyK', { ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: /command palette/i })
    const box = within(dialog).getByRole('combobox')
    await user.type(box, 'zen')
    fireEvent.keyDown(box, { key: 'Escape', isComposing: true })
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 229 })
    expect(dialog).toBeInTheDocument()
    expect(box).toHaveValue('zen')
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

import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { releaseActiveView, setActiveView } from '../editor/activeView'
import { TabBar } from './TabBar'
import { UnpinPrompt } from './UnpinPrompt'

function setup(contents: string[] = ['first', 'second']) {
  const store = initStore(createAppStore())
  const ids = contents.map((c) => {
    const id = store.getState().newNote()
    store.getState().updateContent(id, c)
    return id
  })
  const user = userEvent.setup()
  // The app shows the unpin prompt beside the tab bar (so it works in zen mode too).
  render(
    <>
      <TabBar />
      <UnpinPrompt />
    </>,
  )
  return { store, ids, user, s: () => store.getState() }
}

const tab = (name: string | RegExp) => screen.getByRole('tab', { name })

describe('TabBar', () => {
  it('renders one tab per open note with the active one selected', () => {
    setup()
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    expect(tab(/second/)).toHaveAttribute('aria-selected', 'true')
    expect(tab(/first/)).toHaveAttribute('aria-selected', 'false')
  })

  it('clicking a tab selects it', async () => {
    const { user, ids, s } = setup()
    await user.click(tab(/first/))
    expect(s().session.activeTabId).toBe(ids[0])
  })

  it('clicking + creates and selects a new tab', async () => {
    const { user, s } = setup()
    await user.click(screen.getByRole('button', { name: /new note/i }))
    expect(screen.getAllByRole('tab')).toHaveLength(3)
    expect(tab(/untitled/i)).toHaveAttribute('aria-selected', 'true')
    expect(s().session.openTabIds).toHaveLength(3)
  })

  it('double-click on tab shows rename input; Enter commits, Escape cancels', async () => {
    const { user, ids, s } = setup()
    await user.dblClick(tab(/first/))
    const input = screen.getByRole('textbox', { name: /rename/i })
    await user.clear(input)
    await user.type(input, 'Plan{Enter}')
    expect(s().notes[ids[0]].title).toBe('Plan')
    expect(screen.queryByRole('textbox', { name: /rename/i })).toBeNull()

    await user.dblClick(tab(/Plan/))
    await user.type(screen.getByRole('textbox', { name: /rename/i }), 'zzz{Escape}')
    expect(s().notes[ids[0]].title).toBe('Plan')
  })

  it('renaming without changing anything keeps the title automatic', async () => {
    const { user, ids, s } = setup(['Shopping\nmilk', 'second'])
    await user.dblClick(tab(/Shopping/))
    await user.keyboard('{Enter}')
    expect(s().notes[ids[0]].title).toBeNull()
    const before = s().notes[ids[0]].updatedAt
    // Clicking away without typing doesn't name it either.
    await user.dblClick(tab(/Shopping/))
    await user.click(tab(/second/))
    expect(s().notes[ids[0]].title).toBeNull()
    expect(s().notes[ids[0]].updatedAt).toBe(before)
    // Nor does emptying the box: the name was automatic already, so nothing is saved.
    await user.dblClick(tab(/Shopping/))
    await user.clear(screen.getByRole('textbox', { name: /rename/i }))
    await user.keyboard('{Enter}')
    expect(s().notes[ids[0]].title).toBeNull()
    expect(s().notes[ids[0]].updatedAt).toBe(before)
    // So the tab still follows the first line.
    act(() => s().updateContent(ids[0], 'Groceries\nmilk'))
    expect(tab(/Groceries/)).toBeInTheDocument()
  })

  it('middle-click closes a tab', () => {
    const { ids, s } = setup()
    fireEvent(tab(/first/), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(s().session.openTabIds).toEqual([ids[1]])
  })

  it('close button closes a tab', async () => {
    const { user, ids, s } = setup()
    await user.click(screen.getByLabelText('Close first'))
    expect(s().session.openTabIds).toEqual([ids[1]])
  })

  it('pinned tab shows pin indicator and closing it opens unpin prompt', async () => {
    const { user, ids, s } = setup()
    act(() => s().togglePin(ids[0]))
    expect(within(tab(/first/)).getByLabelText(/pinned/i)).toBeInTheDocument()
    fireEvent(tab(/first/), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/unpin/i)
    await user.click(within(dialog).getByRole('button', { name: /unpin and close/i }))
    expect(s().notes[ids[0]].pinned).toBe(false)
    expect(s().session.openTabIds).toEqual([ids[1]])
  })

  it('context menu lists all tab actions', async () => {
    setup()
    fireEvent.contextMenu(tab(/first/))
    const menu = await screen.findByRole('menu')
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((el) => el.textContent?.trim())
    expect(names).toEqual([
      'Rename',
      'Pin',
      'Duplicate',
      'Tags…',
      'Open side by side',
      'Move left',
      'Move right',
      'Close',
      'Close others',
      'Close tabs to the right',
      'Move to Trash',
      'Copy all text',
      'Download',
      'Download as web page (.html)',
      'Download as Word (.docx)',
      'Print or save as PDF…',
      'Share via link…',
      'Start live pad…',
      'Version history…',
      'Lock with password…',
    ])
  })

  it('context menu Move to Trash turns red when highlighted (no competing colour)', async () => {
    setup()
    fireEvent.contextMenu(tab(/first/))
    const trash = await screen.findByRole('menuitem', { name: 'Move to Trash' })
    expect(trash).toHaveClass('data-[highlighted]:text-danger')
    expect(trash).not.toHaveClass('data-[highlighted]:text-fg')
  })

  it('context menu Move to Trash trashes the note', async () => {
    const { user, ids, s } = setup()
    fireEvent.contextMenu(tab(/first/))
    await user.click(await screen.findByRole('menuitem', { name: 'Move to Trash' }))
    expect(s().notes[ids[0]].deletedAt).not.toBeNull()
  })

  it('context menu Copy all text copies the note and says so', async () => {
    const { user } = setup()
    toastStore.getState().clear()
    // userEvent.setup() installs its own clipboard; replace it afterwards with a spy.
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    fireEvent.contextMenu(tab(/first/))
    await user.click(await screen.findByRole('menuitem', { name: 'Copy all text' }))
    expect(writeText).toHaveBeenCalledWith('first')
    await waitFor(() => expect(toastStore.getState().toasts.at(-1)?.msg).toBe('Copied note text'))
  })

  it('context menu Copy all text says so when the browser blocks the clipboard', async () => {
    const { user } = setup()
    toastStore.getState().clear()
    const writeText = vi.fn(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError')
    })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    fireEvent.contextMenu(tab(/first/))
    await user.click(await screen.findByRole('menuitem', { name: 'Copy all text' }))
    await waitFor(() =>
      expect(toastStore.getState().toasts.at(-1)).toMatchObject({
        msg: 'Couldn’t copy — your browser blocked clipboard access.',
        tone: 'warn',
      }),
    )
  })

  it('hides the open-tabs menu unless at least two tabs have something to list', () => {
    const { s } = setup(['only one'])
    const menu = () => screen.queryByRole('button', { name: /all open tabs/i })
    expect(menu()).toBeNull()
    let blank = ''
    act(() => void (blank = s().newNote()))
    expect(menu()).toBeNull() // a blank "Untitled" tab doesn't count
    act(() => s().updateContent(blank, '   \n  '))
    expect(menu()).toBeNull() // whitespace is still blank
    act(() => s().updateContent(blank, 'second note'))
    expect(menu()).toBeInTheDocument()
    act(() => s().closeTab(blank))
    expect(menu()).toBeNull()
  })

  it('lists only tabs with a title or text', async () => {
    const user = userEvent.setup()
    const { s } = setup(['alpha', 'beta'])
    act(() => void s().newNote())
    await user.click(screen.getByRole('button', { name: /all open tabs/i }))
    // Each tab is a choice, the current one checked.
    const items = await screen.findAllByRole('menuitemradio')
    expect(items.map((i) => i.textContent)).toEqual(['alpha', 'beta'])
  })

  it('Enter that only confirms IME text keeps renaming', async () => {
    const { user, ids, s } = setup()
    await user.dblClick(tab(/first/))
    const input = screen.getByRole('textbox', { name: /rename/i })
    await user.clear(input)
    await user.type(input, 'にほん')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(screen.getByRole('textbox', { name: /rename/i })).toBeInTheDocument()
    expect(s().notes[ids[0]].title).toBeNull()
  })

  it('returns focus to the tab after renaming by keyboard', async () => {
    const { user, s, ids } = setup()
    tab(/first/).focus()
    act(() => s().setUi({ renamingId: ids[0] }))
    const input = await screen.findByRole('textbox', { name: /rename/i })
    await user.clear(input)
    await user.type(input, 'Plan{Enter}')
    expect(tab(/Plan/)).toHaveFocus()
  })

  it('switching to another app mid-rename keeps the box and what was typed', async () => {
    const { user, ids, s } = setup()
    await user.dblClick(tab(/first/))
    const box = screen.getByRole('textbox', { name: /rename/i })
    await user.clear(box)
    await user.type(box, 'Meet')
    // Cmd+Tab or Alt+Tab: the window loses the focus, and the box with it.
    const away = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    onTestFinished(() => away.mockRestore())
    fireEvent.blur(box)
    expect(screen.getByRole('textbox', { name: /rename/i })).toHaveValue('Meet')
    expect(s().notes[ids[0]].title).toBeNull()
    // Back again: the typing carries on.
    away.mockReturnValue(true)
    fireEvent.focus(window)
    expect(box).toHaveFocus()
    await user.keyboard('ing{Enter}')
    expect(s().notes[ids[0]].title).toBe('Meeting')
  })

  it('back from another app, the box has the focus again, even if the page let go of it', async () => {
    const { user, ids, s } = setup()
    await user.dblClick(tab(/first/))
    const box = screen.getByRole('textbox', { name: /rename/i })
    await user.clear(box)
    await user.type(box, 'Meet')
    const away = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    onTestFinished(() => away.mockRestore())
    act(() => box.blur())
    expect(box).toBeInTheDocument()
    away.mockReturnValue(true)
    act(() => void fireEvent.focus(window))
    expect(box).toHaveFocus()
    await user.keyboard('ing{Enter}')
    expect(s().notes[ids[0]].title).toBe('Meeting')
  })

  it('back from another app by way of somewhere else in the app, the name is kept', async () => {
    const { user, ids, s } = setup()
    await user.dblClick(tab(/first/))
    const box = screen.getByRole('textbox', { name: /rename/i })
    await user.clear(box)
    await user.type(box, 'Meet')
    const away = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    onTestFinished(() => away.mockRestore())
    act(() => box.blur())
    // The click that brings the window back lands on another tab: a click away, as any other.
    act(() => tab(/second/).focus())
    away.mockReturnValue(true)
    act(() => void fireEvent.focus(window))
    expect(screen.queryByRole('textbox', { name: /rename/i })).toBeNull()
    expect(s().notes[ids[0]].title).toBe('Meet')
    expect(tab(/second/)).toHaveFocus()
  })

  it('starting a rename brings its tab into view first, and the box follows the strip', () => {
    const { s } = setup(['first', 'second', 'third'])
    const id = s().session.activeTabId!
    const wrapper = tab(/third/).parentElement!
    // The strip was scrolled away from the tab: it's off to the left, outside the strip.
    let left = -300
    wrapper.getBoundingClientRect = () => new DOMRect(left, 4, 120, 28)
    const scrolled: Element[] = []
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this)
      if (this === wrapper) left = 8
    })
    onTestFinished(() => spy.mockRestore())
    act(() => s().setUi({ renamingId: id }))
    expect(scrolled).toContain(wrapper)
    const box = screen.getByRole('textbox', { name: /rename/i })
    expect(box.style.left).toBe('8px')
    // Scrolled while the box is open, the box stays over its tab.
    left = 40
    act(() => void fireEvent.scroll(screen.getByRole('tablist')))
    expect(box.style.left).toBe('40px')
  })

  it('arrow keys move between tabs, Home and End jump to the ends', async () => {
    const { user, s, ids } = setup(['first', 'second', 'third'])
    act(() => s().setActive(ids[0]))
    tab(/first/).focus()
    await user.keyboard('{ArrowRight}')
    expect(tab(/second/)).toHaveFocus()
    expect(tab(/second/)).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{End}')
    expect(tab(/third/)).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(tab(/first/)).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(tab(/third/)).toHaveFocus()
    await user.keyboard('{Home}')
    expect(tab(/first/)).toHaveFocus()
    expect(s().session.activeTabId).toBe(ids[0])
  })
})

describe('focus after the tab menu', () => {
  const later = () => act(() => new Promise((r) => setTimeout(r, 20)))

  it('Escape puts focus back on the tab, not on the page', async () => {
    const { user } = setup()
    tab(/first/).focus()
    fireEvent.contextMenu(tab(/first/))
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await later()
    expect(tab(/first/)).toHaveFocus()
  })

  it('right-clicked from elsewhere (the note), Escape goes back there', async () => {
    const { user } = setup()
    const note = document.body.appendChild(document.createElement('textarea'))
    try {
      note.focus()
      // A right-click: the press focuses the tab on its way, then the menu opens.
      fireEvent.pointerDown(tab(/first/), { button: 2, pointerType: 'mouse' })
      tab(/first/).focus()
      fireEvent.contextMenu(tab(/first/))
      await screen.findByRole('menu')
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
      await later()
      expect(note).toHaveFocus()
    } finally {
      note.remove()
    }
  })

  it('Rename keeps focus in the rename box', async () => {
    const { user } = setup()
    tab(/first/).focus()
    fireEvent.contextMenu(tab(/first/))
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    await later()
    expect(screen.getByRole('textbox', { name: /rename/i })).toHaveFocus()
  })

  it('Close: the tab is gone, so focus goes to the note now showing', async () => {
    const { user, ids, s } = setup()
    const view = new EditorView({ doc: 'second', parent: document.body })
    setActiveView(view)
    try {
      tab(/first/).focus()
      fireEvent.contextMenu(tab(/first/))
      await user.click(await screen.findByRole('menuitem', { name: 'Close' }))
      expect(s().session.openTabIds).toEqual([ids[1]])
      await later()
      expect(view.hasFocus).toBe(true)
    } finally {
      releaseActiveView(view)
      view.destroy()
    }
  })
})

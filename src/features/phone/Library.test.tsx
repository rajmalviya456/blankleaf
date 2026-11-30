import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import type { ShareRow } from '../../db/db'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import type { ShareHost } from '../share/host'
import { setShareHost } from '../share/shareStore'
import { phoneStore } from './phoneStore'

let media: ReturnType<typeof stubMedia>
beforeEach(async () => {
  // The last test's unmount steps back over its history entries two of jsdom's tasks later:
  // let that land, then start on an entry of no sheet's, as a fresh page load does.
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  history.replaceState(null, '')
  phoneStore.setState({ stack: [], previewByTab: {}, librarySection: 'notes' })
})
afterEach(() => {
  media?.restore()
  setShareHost(null)
})
/** Press Back and wait for the browser's popstate (jsdom fires it a moment later) to land. */
const back = async () =>
  act(async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    history.back()
    await popped
    await new Promise((r) => setTimeout(r, 0))
  })

function setup(titles: string[]) {
  media = stubMedia({ phone: true, touch: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const ids = titles.map((t) => {
    const id = s().newNote()
    s().updateContent(id, t)
    return id
  })
  render(<App />)
  return { s, ids, user: userEvent.setup() }
}
const openLibrary = async () => {
  act(() => phoneStore.getState().open('library'))
  return screen.findByRole('dialog', { name: 'Library' })
}

describe('Library', () => {
  it('opens on Notes; tapping a note opens it and closes the Library', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    act(() => s().closeTab(ids[0]))
    const lib = await openLibrary()
    expect(within(lib).getByRole('tab', { name: 'Notes' })).toHaveAttribute('aria-selected', 'true')
    await user.click(within(lib).getByText('alpha'))
    expect(s().session.activeTabId).toBe(ids[0])
    expect(phoneStore.getState().stack).toEqual([])
  })

  it('its section tabs are tied to the panel they show, which is named after the chosen one', async () => {
    const { user } = setup(['alpha'])
    const lib = await openLibrary()
    const panel = within(lib).getByRole('tabpanel', { name: 'Notes' })
    for (const tab of within(lib).getAllByRole('tab'))
      expect(tab).toHaveAttribute('aria-controls', panel.id)
    await user.click(within(lib).getByRole('tab', { name: 'Trash' }))
    expect(within(lib).getByRole('tabpanel', { name: 'Trash' })).toBe(panel)
  })

  it('Search: the box takes focus and a result opens at the match', async () => {
    const { s, ids, user } = setup(['alpha', 'needle in here'])
    act(() => s().setActive(ids[0]))
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('tab', { name: 'Search' }))
    const box = await within(lib).findByRole('searchbox')
    expect(box).toHaveFocus()
    await user.type(box, 'needle{Enter}')
    expect(s().session.activeTabId).toBe(ids[1])
    expect(phoneStore.getState().stack).toEqual([])
  })

  it('Trash: Restore is visible; permanent delete asks first', async () => {
    const { s, ids, user } = setup(['alpha'])
    act(() => s().trashNote(ids[0]))
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('tab', { name: 'Trash' }))
    expect(within(lib).getByRole('button', { name: 'Restore alpha' })).toBeInTheDocument()
    await user.click(within(lib).getByRole('button', { name: 'Delete alpha permanently' }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('note row ⋯ → Move to Trash: Undo toast, note never opened', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    act(() => s().closeTab(ids[0]))
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'Actions for alpha' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Move to Trash' }))
    expect(s().notes[ids[0]].deletedAt).not.toBeNull()
    expect(s().session.openTabIds).not.toContain(ids[0])
    expect(toastStore.getState().toasts.at(-1)?.action?.label).toBe('Undo')
  })

  it('footer opens Settings, What’s new and About, and cycles the theme', async () => {
    const { s, user } = setup(['alpha'])
    let lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'Settings' }))
    expect(s().ui.settingsOpen).toBe(true)
    act(() => s().setUi({ settingsOpen: false }))
    lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'What’s new' }))
    expect(s().ui.whatsNewOpen).toBe(true)
    act(() => s().setUi({ whatsNewOpen: false }))
    lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'About' }))
    expect(s().ui.aboutOpen).toBe(true)
    act(() => s().setUi({ aboutOpen: false }))
    lib = await openLibrary()
    const before = s().settings.theme
    await user.click(within(lib).getByRole('button', { name: /^Theme:/ }))
    expect(s().settings.theme).not.toBe(before)
  })

  it('active shares row only while sharing; it opens the shares sheet', async () => {
    const { user } = setup(['alpha'])
    let lib = await openLibrary()
    expect(within(lib).queryByRole('button', { name: /^Sharing/ })).toBeNull()
    const rows = [
      {
        id: 'x',
        noteId: 'n',
        title: 'alpha',
        createdAt: Date.now(),
        expiresAt: Date.now() + 120_000,
        opens: 0,
        password: null,
      },
    ]
    act(() =>
      setShareHost({
        subscribe: () => () => {},
        active: () => rows,
        stop: async () => {},
        messageFor: () => '',
      } as unknown as ShareHost),
    )
    act(() => phoneStore.getState().closeAll())
    lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: /^Sharing 1 note/ }))
    expect(await screen.findByRole('dialog', { name: 'Active shares' })).toBeInTheDocument()
    act(() => setShareHost(null))
  })
})

describe('opening a note from the Library', () => {
  it('New note opens it and closes the Library onto it, as tapping a row does', async () => {
    const { s, ids, user } = setup(['alpha'])
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'New note' }))
    expect(s().session.activeTabId).not.toBe(ids[0])
    expect(s().session.openTabIds).toHaveLength(2)
    expect(phoneStore.getState().stack).toEqual([])
  })

  it('Trash → Restore → Open on its toast closes the Library onto the note', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    act(() => s().trashNote(ids[0]))
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('tab', { name: 'Trash' }))
    await user.click(within(lib).getByRole('button', { name: 'Restore alpha' }))
    const open = toastStore.getState().toasts.at(-1)?.action
    expect(open?.label).toBe('Open')
    act(() => open!.run())
    expect(s().session.activeTabId).toBe(ids[0])
    expect(phoneStore.getState().stack).toEqual([])
  })
})

describe('Back with a menu open in the Library', () => {
  it('closes Sort notes, not the Library, as Escape does', async () => {
    const { user } = setup(['alpha'])
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'Sort notes' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    await back()
    expect(phoneStore.getState().stack).toEqual(['library'])
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Library' })).toBeInTheDocument()
  })

  it('closes a row’s ⋯ menu, not the Library', async () => {
    const { user } = setup(['alpha'])
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'Actions for alpha' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    await back()
    expect(phoneStore.getState().stack).toEqual(['library'])
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('Escape in the Library search', () => {
  it('with text, clears the search and keeps the Library; with none, closes it', async () => {
    const { s, user } = setup(['alpha', 'needle'])
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('tab', { name: 'Search' }))
    const box = await within(lib).findByRole('searchbox')
    await user.type(box, 'needle')
    await user.keyboard('{Escape}')
    expect(s().ui.searchQuery).toBe('')
    expect(phoneStore.getState().stack).toEqual(['library'])
    expect(box).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(phoneStore.getState().stack).toEqual([])
  })
})

const shareRow = (patch: Partial<ShareRow>) =>
  ({
    id: 'x',
    noteId: 'n',
    title: 'alpha',
    createdAt: Date.now(),
    expiresAt: Date.now() + 120_000,
    opens: 0,
    lastOpenedAt: null,
    password: null,
    ...patch,
  }) as ShareRow

function fakeShares(initial: ShareRow[]) {
  let rows = initial
  const listeners = new Set<() => void>()
  setShareHost({
    subscribe: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    active: () => rows,
    reconnecting: () => [],
    messageFor: () => '',
    stop: async (id: string) => {
      rows = rows.filter((r) => r.id !== id)
      listeners.forEach((cb) => cb())
    },
  } as unknown as ShareHost)
}

describe('focus around the Library', () => {
  it('closing it with Close, Escape or Back hands focus back to the top bar’s Library button', async () => {
    const { user } = setup(['alpha'])
    const button = screen.getByRole('button', { name: 'Library' })
    const reopen = async () => {
      await user.click(button)
      return screen.findByRole('dialog', { name: 'Library' })
    }
    await user.click(within(await reopen()).getByRole('button', { name: 'Close Library' }))
    await waitFor(() => expect(button).toHaveFocus())
    await reopen()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
    await reopen()
    await back()
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('stopping the last share in Active shares over it keeps focus inside the Library', async () => {
    const { user } = setup(['alpha'])
    fakeShares([shareRow({})])
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: /^Sharing 1 note/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Active shares' })
    await user.click(within(sheet).getByRole('button', { name: /^Stop sharing/ }))
    await waitFor(() => expect(sheet).not.toBeInTheDocument())
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(phoneStore.getState().stack).toEqual(['library'])
    expect(screen.getByRole('dialog', { name: 'Library' })).toContainElement(
      document.activeElement as HTMLElement,
    )
  })
})

describe('touch targets in the Library', () => {
  // The open section's fill is barely lighter than the track: its edge shows it (3:1).
  it('the open section’s tab shows an edge (3:1), not only a lighter fill', async () => {
    setup(['alpha'])
    const lib = await openLibrary()
    for (const tab of within(lib).getAllByRole('tab'))
      expect(tab).toHaveClass('aria-selected:ring-1', 'aria-selected:ring-border-field')
  })

  it('section tabs, tag chips, Clear search and Empty Trash are 44px on phones', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    act(() => s().setNoteTags(ids[0], ['a']))
    act(() => s().trashNote(ids[1]))
    const lib = await openLibrary()
    for (const tab of within(lib).getAllByRole('tab')) expect(tab.className).toMatch(/\bh-11\b/)
    // Sized for touch (as on a touch laptop or tablet), not by the phone's width.
    expect(within(lib).getByRole('button', { name: 'a, 1 note' })).toHaveClass(
      'min-h-11',
      'min-w-11',
    )

    await user.click(within(lib).getByRole('tab', { name: 'Search' }))
    await user.type(await within(lib).findByRole('searchbox'), 'alpha')
    const clear = within(lib).getByRole('button', { name: 'Clear search' })
    expect(clear.className).toContain('max-sm:size-11')

    await user.click(within(lib).getByRole('tab', { name: 'Trash' }))
    const empty = within(lib).getByRole('button', { name: 'Empty Trash' })
    expect(empty.className).toContain('max-sm:min-h-11')
  })
})

describe('a row’s ⋯ in the Library', () => {
  it('a scroll that starts on it opens nothing; a tap opens its menu', async () => {
    setup(['alpha'])
    const lib = await openLibrary()
    const more = within(lib).getByRole('button', { name: 'Actions for alpha' })
    // The browser takes the touch to scroll the list: pointercancel, and no click.
    fireEvent.pointerDown(more, { pointerType: 'touch', clientX: 300, clientY: 100 })
    fireEvent.pointerCancel(more, { pointerType: 'touch' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(phoneStore.getState().stack).toEqual(['library'])
    // A tap: lifted about where it came down.
    fireEvent.pointerDown(more, { pointerType: 'touch', clientX: 300, clientY: 100 })
    fireEvent.pointerUp(more, { pointerType: 'touch', clientX: 302, clientY: 101 })
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(phoneStore.getState().stack).toHaveLength(2)
  })

  it('its menu fits the space it has and scrolls (a top row, phone held sideways)', async () => {
    const { user } = setup(['alpha'])
    const lib = await openLibrary()
    await user.click(within(lib).getByRole('button', { name: 'Actions for alpha' }))
    expect(await screen.findByRole('menu')).toHaveClass(
      'max-h-[var(--radix-dropdown-menu-content-available-height)]',
      'overflow-y-auto',
    )
  })
})

describe('two fingers on the Library’s notes', () => {
  it('a pinch or two-finger tap opens no note’s menu', async () => {
    setup(['alpha', 'beta'])
    const lib = await openLibrary()
    const row = (title: string) => within(lib).getByText(title).closest('button')!
    vi.useFakeTimers()
    try {
      fireEvent.pointerDown(row('alpha'), { pointerType: 'touch', pointerId: 1 })
      fireEvent.pointerDown(row('beta'), { pointerType: 'touch', pointerId: 2 })
      // The browser takes the pinch to zoom: both pointers are cancelled, then leave.
      fireEvent.pointerCancel(row('alpha'), { pointerType: 'touch', pointerId: 1 })
      fireEvent.pointerLeave(row('beta'), { pointerType: 'touch', pointerId: 2 })
      act(() => void vi.advanceTimersByTime(700))
      expect(screen.queryByRole('menu')).toBeNull()
      expect(phoneStore.getState().stack).toEqual(['library'])
      // Held down together, neither is a long-press either.
      fireEvent.pointerDown(row('alpha'), { pointerType: 'touch', pointerId: 3 })
      fireEvent.pointerDown(row('beta'), { pointerType: 'touch', pointerId: 4 })
      act(() => void vi.advanceTimersByTime(700))
      expect(screen.queryByRole('menu')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

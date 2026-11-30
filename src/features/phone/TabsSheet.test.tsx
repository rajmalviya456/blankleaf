import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { tabMoveNews } from '../tabs/tabDragA11y'
import { phoneStore } from './phoneStore'

let media: ReturnType<typeof stubMedia>
beforeEach(async () => {
  // The last test's unmount steps back over its history entries two of jsdom's tasks later:
  // let that land, then start on an entry of no sheet's, as a fresh page load does.
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  history.replaceState(null, '')
  phoneStore.setState({ stack: [], previewByTab: {} })
})
afterEach(() => {
  media?.restore()
  vi.restoreAllMocks()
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
  media = stubMedia({ phone: true })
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
const openSheet = async () => {
  act(() => phoneStore.getState().open('tabs'))
  return screen.findByRole('dialog', { name: 'Open tabs' })
}

describe('Tabs sheet', () => {
  it('tapping a row activates that tab and closes the sheet', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'alpha' }))
    expect(s().session.activeTabId).toBe(ids[0])
    expect(phoneStore.getState().stack).toEqual([])
  })

  it('marks the active tab and lists pinned tabs first', async () => {
    const { s, ids } = setup(['alpha', 'beta'])
    act(() => s().togglePin(ids[1]))
    const sheet = await openSheet()
    const rows = within(sheet).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('beta')
    expect(within(sheet).getByRole('button', { name: 'beta' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  it('says which tabs are pinned, as the pin by their title shows', async () => {
    const { s, ids } = setup(['alpha', 'beta'])
    act(() => s().togglePin(ids[1]))
    const sheet = await openSheet()
    expect(within(sheet).getByRole('button', { name: 'beta' })).toHaveAccessibleDescription(
      'Pinned',
    )
    expect(within(sheet).getByRole('button', { name: 'alpha' })).not.toHaveAccessibleDescription()
  })

  it('every laptop tab-menu action is reachable from the row actions', async () => {
    const { user } = setup(['alpha'])
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for alpha' }))
    const actions = await screen.findByRole('dialog', { name: 'alpha' })
    for (const label of [
      'Rename',
      'Pin',
      'Duplicate',
      'Share…',
      'Copy text',
      'Download',
      'Close',
      'Close others',
      'Close tabs below',
      'Move up',
      'Move down',
      'Move to Trash',
    ])
      expect(within(actions).getByRole('button', { name: label })).toBeInTheDocument()
  })

  it('row actions run: Duplicate adds a tab, Close others leaves one', async () => {
    const { s, user } = setup(['alpha', 'beta'])
    let sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for alpha' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'alpha' })).getByRole('button', {
        name: 'Duplicate',
      }),
    )
    expect(s().session.openTabIds).toHaveLength(3)
    sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for beta' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'beta' })).getByRole('button', {
        name: 'Close others',
      }),
    )
    expect(s().session.openTabIds).toHaveLength(1)
  })

  it('closing a pinned tab asks to unpin first', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    act(() => s().togglePin(ids[0]))
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Close alpha' }))
    const prompt = await screen.findByRole('alertdialog', { name: /unpin “alpha”/i })
    await user.click(within(prompt).getByRole('button', { name: 'Unpin and close' }))
    expect(s().session.openTabIds).not.toContain(ids[0])
  })

  it('rename inline: Enter commits, Escape cancels', async () => {
    const { s, ids, user } = setup(['alpha'])
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for alpha' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'alpha' })).getByRole('button', {
        name: 'Rename',
      }),
    )
    const field = await screen.findByRole('textbox', { name: 'Rename note' })
    await user.clear(field)
    await user.type(field, 'Groceries{Enter}')
    expect(s().notes[ids[0]].title).toBe('Groceries')
  })

  it('rename: closing the sheet with Back or a drag keeps what was typed', async () => {
    const { s, ids, user } = setup(['alpha'])
    const rename = async (name: string) => {
      const sheet = await openSheet()
      await user.click(within(sheet).getByRole('button', { name: `Actions for ${name}` }))
      await user.click(
        within(await screen.findByRole('dialog', { name })).getByRole('button', {
          name: 'Rename',
        }),
      )
      const field = await screen.findByRole('textbox', { name: 'Rename note' })
      await user.clear(field)
      return field
    }
    await user.type(await rename('alpha'), 'Groceries')
    const renames = vi.spyOn(s(), 'renameNote')
    // Back, or dragging the sheet down: the sheet goes, and the box with it, without a blur.
    act(() => phoneStore.getState().close())
    expect(s().notes[ids[0]].title).toBe('Groceries')
    expect(s().ui.renamingId).toBeNull()
    expect(renames).toHaveBeenCalledTimes(1)

    // Escape still cancels, and closing the sheet afterwards saves nothing.
    await user.type(await rename('Groceries'), 'Shopping{Escape}')
    expect(s().ui.renamingId).toBeNull()
    act(() => phoneStore.getState().close())
    expect(s().notes[ids[0]].title).toBe('Groceries')

    // Enter saves once, not again as the box goes.
    await user.type(await rename('Groceries'), 'Errands{Enter}')
    act(() => phoneStore.getState().close())
    expect(s().notes[ids[0]].title).toBe('Errands')
    expect(renames).toHaveBeenCalledTimes(2)
  })

  it('reorder: a drag handle per row, and Move down in the row actions', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    const sheet = await openSheet()
    expect(within(sheet).getByRole('button', { name: 'Reorder alpha' })).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for alpha' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'alpha' })).getByRole('button', {
        name: 'Move down',
      }),
    )
    expect(s().session.openTabIds).toEqual([ids[1], ids[0]])
  })

  it('Move down and Move up say where the tab is now, as Move right and left do on a laptop', async () => {
    tabMoveNews.setState({ said: '' })
    const { s, ids, user } = setup(['alpha', 'beta'])
    const sheet = await openSheet()
    const move = async (name: string) => {
      await user.click(within(sheet).getByRole('button', { name: 'Actions for alpha' }))
      const actions = await screen.findByRole('dialog', { name: 'alpha' })
      await user.click(within(actions).getByRole('button', { name }))
    }
    await move('Move down')
    expect(s().session.openTabIds).toEqual([ids[1], ids[0]])
    expect(within(sheet).getByText('alpha moved to position 2 of 2.')).toHaveAttribute(
      'aria-live',
      'polite',
    )
    await move('Move up')
    expect(within(sheet).getByText('alpha moved to position 1 of 2.')).toBeInTheDocument()
  })

  it('Move up and Move down are off where the tab can’t go: pinned tabs stay before the rest', async () => {
    const { s, ids, user } = setup(['alpha', 'beta', 'gamma'])
    act(() => s().togglePin(ids[0]))
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for beta' }))
    let actions = await screen.findByRole('dialog', { name: 'beta' })
    expect(within(actions).getByRole('button', { name: 'Move up' })).toBeDisabled()
    expect(within(actions).getByRole('button', { name: 'Move down' })).toBeEnabled()
    await user.keyboard('{Escape}')
    await user.click(within(await openSheet()).getByRole('button', { name: 'Actions for alpha' }))
    actions = await screen.findByRole('dialog', { name: 'alpha' })
    expect(within(actions).getByRole('button', { name: 'Move down' })).toBeDisabled()
  })

  it('reorder by keyboard: Space picks a row up, not Enter; moves say the title, not the id', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    const sheet = await openSheet()
    // jsdom has no layout: stack the rows 48px apart so the arrow keys can move one.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const i = [...sheet.querySelectorAll('li')].findIndex((row) => row.contains(this))
      return i < 0 ? new DOMRect() : new DOMRect(0, i * 48, 320, 48)
    })
    const handle = within(sheet).getByRole('button', { name: 'Reorder alpha' })
    const live = within(sheet).getByRole('status')
    const neverAnId = () => ids.forEach((id) => expect(live.textContent).not.toContain(id))
    handle.focus()
    await user.keyboard('{Enter}')
    expect(handle).not.toHaveAttribute('aria-pressed')

    await user.keyboard(' ')
    expect(live).toHaveTextContent('Picked up alpha. Position 1 of 2.')
    await user.keyboard('{ArrowDown}')
    expect(live).toHaveTextContent('alpha moved to position 2 of 2.')
    neverAnId()
    await user.keyboard('{Enter}')
    expect(s().session.openTabIds).toEqual([ids[1], ids[0]])
    expect(live).toHaveTextContent('Dropped alpha at position 2 of 2.')

    // Escape puts it back, and only that: the sheet stays open.
    await user.keyboard(' ')
    await user.keyboard('{ArrowUp}')
    await user.keyboard('{Escape}')
    expect(s().session.openTabIds).toEqual([ids[1], ids[0]])
    expect(live).toHaveTextContent('alpha is back at position 2 of 2.')
    neverAnId()
    expect(phoneStore.getState().stack).toEqual(['tabs'])
  })

  /** jsdom has no layout: stack the sheet's rows 48px apart so the arrow keys can move one. */
  const stackRows = (sheet: HTMLElement) =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const i = [...sheet.querySelectorAll('li')].findIndex((row) => row.contains(this))
      return i < 0 ? new DOMRect() : new DOMRect(0, i * 48, 320, 48)
    })

  it('reorder by keyboard keeps a tab on its own side of the pinned tabs, and says only where it can go', async () => {
    const { s, ids, user } = setup(['todo', 'alpha', 'beta'])
    act(() => s().togglePin(ids[0]))
    const sheet = await openSheet()
    stackRows(sheet)
    const live = within(sheet).getByRole('status')
    /** How far a row has moved aside, making way for the one being moved. */
    const shift = (name: string) => {
      const row = within(sheet).getByRole('button', { name }).closest('li')!
      return Number(/translate3d\([-\d.]+px, (-?[\d.]+)px/.exec(row.style.transform)?.[1] ?? 0)
    }
    within(sheet).getByRole('button', { name: 'Reorder beta' }).focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowUp}')
    expect(live).toHaveTextContent('beta moved to position 2 of 3.')
    await user.keyboard('{ArrowUp}')
    expect(live).toHaveTextContent('beta moved to position 2 of 3.')
    expect(shift('todo')).toBe(0)
    await user.keyboard('{Enter}')
    expect(s().session.openTabIds).toEqual([ids[0], ids[2], ids[1]])
  })

  it('the row being moved is lifted over the rows making way for it', async () => {
    const { user } = setup(['groceries', 'work'])
    const sheet = await openSheet()
    stackRows(sheet)
    const handle = within(sheet).getByRole('button', { name: 'Reorder groceries' })
    handle.focus()
    await user.keyboard(' ')
    await user.keyboard('{ArrowDown}')
    expect(handle.closest('li')).toHaveClass('relative', 'z-10', 'bg-bg-elev', 'shadow-lg')
    await user.keyboard('{Enter}')
    expect(handle.closest('li')).not.toHaveClass('z-10')
  })

  it('30 tabs and a very long title: the list scrolls and titles truncate', async () => {
    setup(['x'.repeat(200), ...Array.from({ length: 29 }, (_, i) => `note ${i}`)])
    const sheet = await openSheet()
    const list = within(sheet).getByRole('list', { name: 'Open tabs' })
    expect(list.className).toContain('overflow-y-auto')
    expect(within(sheet).getAllByRole('listitem')).toHaveLength(30)
    const long = within(sheet).getByRole('button', { name: 'x'.repeat(40) })
    expect(long.querySelector('.truncate')).not.toBeNull()
  })

  it('footer: New note, and Reopen closed tab only when something was closed', async () => {
    const { s, ids, user } = setup(['alpha', 'beta'])
    let sheet = await openSheet()
    expect(within(sheet).getByRole('button', { name: 'Reopen closed tab' })).toBeDisabled()
    act(() => s().closeTab(ids[1]))
    sheet = await screen.findByRole('dialog', { name: 'Open tabs' })
    await user.click(within(sheet).getByRole('button', { name: 'Reopen closed tab' }))
    expect(s().session.openTabIds).toContain(ids[1])
    sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'New note' }))
    expect(s().session.openTabIds).toHaveLength(3)
  })

  it('Back with New from template open closes the menu, not the sheet', async () => {
    const { user } = setup(['alpha'])
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'New from template' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    await back()
    expect(phoneStore.getState().stack).toEqual(['tabs'])
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Escape in the rename box cancels the rename and keeps the sheet; a second Escape closes it', async () => {
    const { s, ids, user } = setup(['alpha'])
    const sheet = await openSheet()
    await user.click(within(sheet).getByRole('button', { name: 'Actions for alpha' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'alpha' })).getByRole('button', {
        name: 'Rename',
      }),
    )
    const field = await screen.findByRole('textbox', { name: 'Rename note' })
    await user.type(field, 'X{Escape}')
    expect(s().ui.renamingId).toBeNull()
    expect(s().notes[ids[0]].title).toBeNull()
    expect(phoneStore.getState().stack).toEqual(['tabs'])
    // Focus goes back to the row, not to the sheet as a whole.
    expect(within(sheet).getByRole('button', { name: 'alpha' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(phoneStore.getState().stack).toEqual([])
  })

  it('✕ on a tab moves focus to the next row’s Close, else the one before, else the sheet’s first control', async () => {
    const { user } = setup(['alpha', 'beta', 'gamma'])
    const sheet = await openSheet()
    const close = (name: string) => within(sheet).getByRole('button', { name: `Close ${name}` })
    await user.click(close('alpha'))
    expect(close('beta')).toHaveFocus()
    await user.click(close('gamma'))
    expect(close('beta')).toHaveFocus()
    await user.click(close('beta'))
    expect(within(sheet).getByRole('button', { name: 'New note' })).toHaveFocus()
  })
})

describe('two fingers on the Tabs sheet', () => {
  it('a pinch or two-finger tap opens no tab’s actions', async () => {
    setup(['alpha', 'beta'])
    const sheet = await openSheet()
    const row = (name: string) => within(sheet).getByRole('button', { name })
    vi.useFakeTimers()
    try {
      fireEvent.pointerDown(row('alpha'), { pointerType: 'touch', pointerId: 1 })
      fireEvent.pointerDown(row('beta'), { pointerType: 'touch', pointerId: 2 })
      // The browser takes the pinch to zoom: both pointers are cancelled, then leave.
      fireEvent.pointerCancel(row('alpha'), { pointerType: 'touch', pointerId: 1 })
      fireEvent.pointerLeave(row('beta'), { pointerType: 'touch', pointerId: 2 })
      act(() => void vi.advanceTimersByTime(700))
      expect(phoneStore.getState().stack).toEqual(['tabs'])
      // Held down together, neither is a long-press either.
      fireEvent.pointerDown(row('alpha'), { pointerType: 'touch', pointerId: 3 })
      fireEvent.pointerDown(row('beta'), { pointerType: 'touch', pointerId: 4 })
      act(() => void vi.advanceTimersByTime(700))
      expect(phoneStore.getState().stack).toEqual(['tabs'])
    } finally {
      vi.useRealTimers()
    }
  })
})

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { TabBar } from './TabBar'
import { loadTabDrag, tabDragStore } from './tabDragStore'

// The drag code downloads after start-up: the tabs are there, and in use, before it.
beforeEach(() => tabDragStore.setState({ Engine: null, drags: {} }))

function setup() {
  const store = initStore(createAppStore())
  const ids = ['Groceries', 'Work', 'Ideas'].map((c) => {
    const id = store.getState().newNote()
    store.getState().updateContent(id, c)
    return id
  })
  render(<TabBar />)
  return { ids, user: userEvent.setup(), s: () => store.getState() }
}
const tab = (name: string | RegExp) => screen.getByRole('tab', { name })
const arrived = () => act(() => loadTabDrag())

describe('tabs before their drag code has downloaded', () => {
  it('work, and don’t say they can be picked up', async () => {
    const { ids, s } = setup()
    fireEvent.click(tab(/Work/))
    expect(s().session.activeTabId).toBe(ids[1])
    expect(tab(/Work/)).not.toHaveAttribute('aria-describedby')
    await arrived()
    expect(tab(/Work/)).toHaveAccessibleDescription(/pick up/i)
  })

  it('are the same tabs once it has: focus stays, and Space then picks one up', async () => {
    const { user } = setup()
    const ideas = tab(/Ideas/)
    ideas.focus()
    await arrived()
    expect(tab(/Ideas/)).toBe(ideas)
    expect(ideas).toHaveFocus()
    await user.keyboard(' ')
    expect(ideas).toHaveAttribute('aria-pressed', 'true')
    await user.keyboard('{Escape}')
  })

  it('keep a half-typed name, and an open menu, as it arrives', async () => {
    const { ids, s } = setup()
    act(() => s().setUi({ renamingId: ids[0] }))
    const box = screen.getByRole('textbox', { name: /rename/i })
    fireEvent.change(box, { target: { value: 'Shopp' } })
    await arrived()
    expect(screen.getByRole('textbox', { name: /rename/i })).toBe(box)
    expect(box).toHaveValue('Shopp')
    act(() => s().setUi({ renamingId: null }))

    act(() => tabDragStore.setState({ Engine: null }))
    fireEvent.contextMenu(tab(/Work/))
    const menu = await screen.findByRole('menu')
    await arrived()
    expect(screen.getByRole('menu')).toBe(menu)
  })
})

describe('downloading the drag code', () => {
  it('starts by itself, and again on pointing at the tabs if that failed', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    setup()
    await waitFor(() => expect(tabDragStore.getState().Engine).not.toBeNull())
    act(() => tabDragStore.setState({ Engine: null }))
    fireEvent.pointerEnter(screen.getByRole('tablist'))
    await waitFor(() => expect(tabDragStore.getState().Engine).not.toBeNull())
    expect(log).not.toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('a tab that closes', () => {
  it('leaves nothing of its drag behind', async () => {
    const { ids, s } = setup()
    await arrived()
    expect(Object.keys(tabDragStore.getState().drags).sort()).toEqual([...ids].sort())
    act(() => s().closeTab(ids[1]))
    expect(Object.keys(tabDragStore.getState().drags).sort()).toEqual([ids[0], ids[2]].sort())
  })
})

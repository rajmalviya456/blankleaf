import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { TabBar } from '../tabs/TabBar'
import { NotesList } from './NotesList'

function setup() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const ids = ['Groceries', 'Work', 'Ideas'].map((c) => {
    const id = s().newNote()
    s().updateContent(id, c)
    return id
  })
  const user = userEvent.setup()
  render(
    <>
      <TabBar />
      <NotesList />
    </>,
  )
  return { ids, s, user }
}

const row = (name: RegExp) =>
  within(screen.getByRole('list', { name: 'Notes' })).getByRole('button', {
    name: new RegExp(`^${name.source}`),
  })
const tab = (name: RegExp) => screen.getByRole('tab', { name })
const item = (name: string) => screen.getByRole('menuitem', { name })
const menuNames = async () =>
  within(await screen.findByRole('menu'))
    .getAllByRole('menuitem')
    .map((i) => `${i.textContent}${i.hasAttribute('data-disabled') ? ' (off)' : ''}`)

describe('right-click on a note in the list', () => {
  it('shows the menu its tab shows', async () => {
    const { user } = setup()
    fireEvent.contextMenu(tab(/Work/))
    const fromTab = await menuNames()
    await user.keyboard('{Escape}')
    // The browser's own menu doesn't show.
    expect(fireEvent.contextMenu(row(/Work/))).toBe(false)
    expect(await menuNames()).toEqual(fromTab)
  })

  it('works over the row’s trash button too', async () => {
    setup()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Move “Work” to Trash' }))
    expect(await screen.findByRole('menu')).toBeInTheDocument()
  })

  it('acts on that note, without opening it', async () => {
    const { ids, s, user } = setup()
    fireEvent.contextMenu(row(/Groceries/))
    await user.click(await screen.findByRole('menuitem', { name: 'Pin' }))
    expect(s().notes[ids[0]].pinned).toBe(true)
    expect(s().session.activeTabId).toBe(ids[2])
  })

  it('has nothing to move or close for a note with no tab', async () => {
    const { ids, s } = setup()
    act(() => s().closeTab(ids[0]))
    fireEvent.contextMenu(row(/Groceries/))
    await screen.findByRole('menu')
    for (const name of [
      'Move left',
      'Move right',
      'Close',
      'Close others',
      'Close tabs to the right',
    ])
      expect(item(name)).toHaveAttribute('data-disabled')
    expect(item('Rename')).not.toHaveAttribute('data-disabled')
  })

  it('renames a note with no tab, in the tab it opens', async () => {
    const { ids, s, user } = setup()
    act(() => s().closeTab(ids[0]))
    fireEvent.contextMenu(row(/Groceries/))
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const box = await screen.findByRole('textbox', { name: 'Rename note' })
    await user.clear(box)
    await user.type(box, 'Shopping{Enter}')
    expect(s().notes[ids[0]].title).toBe('Shopping')
  })
})

describe('the note menu from the keyboard', () => {
  it.each([
    ['the menu key', { key: 'ContextMenu' }],
    ['Shift+F10', { key: 'F10', shiftKey: true }],
  ])('opens on %s, and Escape goes back to the note', async (_, keys) => {
    const { user } = setup()
    row(/Work/).focus()
    fireEvent.keyDown(row(/Work/), keys)
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(row(/Work/)).toHaveFocus()
  })

  it('Move to Trash leaves the focus on the next note', async () => {
    const { ids, s, user } = setup()
    row(/Work/).focus()
    fireEvent.keyDown(row(/Work/), { key: 'ContextMenu' })
    await user.click(await screen.findByRole('menuitem', { name: 'Move to Trash' }))
    expect(s().notes[ids[1]].deletedAt).not.toBeNull()
    const rows = [...document.querySelectorAll('li[data-note]')]
    expect(rows.some((r) => r.contains(document.activeElement))).toBe(true)
  })
})

import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { App } from '../App'

afterEach(() => toastStore.getState().clear())

describe('when the last open note goes', () => {
  it('Move to Trash in the toolbar hands the focus to New note, not the page', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'only note' })
    render(<App />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Move to Trash' }))
    expect(store.getState().session.activeTabId).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'New note' })).toHaveFocus()
  })

  it('focus anywhere else stays where it is', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'only note' })
    store.getState().setSidebar({ open: true, panel: 'search' })
    render(<App />)
    const search = await screen.findByRole('searchbox', { name: 'Search all notes' })
    act(() => search.focus())
    act(() => store.getState().trashNote(id))
    expect(search).toHaveFocus()
  })
})

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { servePad, setNotePad } from '../../../tests/pad'
import { createPadDoc, padText } from '../../features/pad/doc'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { App } from '../App'

const disposals: (() => void)[] = []
afterEach(() => {
  toastStore.getState().clear()
  disposals.splice(0).forEach((d) => d())
})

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

describe('ticking a box in the preview of a pad note', () => {
  function previewOf(content: string) {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content, mode: 'markdown', language: 'markdown' })
    store.getState().setViewState(id, { previewMode: 'preview' })
    return { store, id, s: () => store.getState() }
  }
  const padDoc = (content: string) =>
    createPadDoc({ content, title: '', language: 'markdown', mode: 'markdown' })

  it('is not possible on a guest’s copy of an ended pad', async () => {
    const { store, id, s } = previewOf('- [ ] milk')
    setNotePad(store, id, { id: 'p1', role: 'guest', state: 'closed', endedAt: 1 })
    render(<App />)
    const box = await screen.findByRole('checkbox', { name: 'milk' })
    expect(box).toBeDisabled()
    expect(box).toHaveAccessibleDescription('This pad copy is read-only.')
    await userEvent.setup().click(box)
    expect(s().notes[id].content).toBe('- [ ] milk')
  })

  it('waits on a live pad until the pad runs in this tab, then reaches the pad', async () => {
    const { store, id, s } = previewOf('- [ ] milk')
    setNotePad(store, id, { id: 'p1', role: 'guest', state: 'live' })
    const pad = servePad(store, id, null)
    disposals.push(pad.dispose)
    render(<App />)
    const box = await screen.findByRole('checkbox', { name: 'milk' })
    expect(box).toBeDisabled()
    expect(box).toHaveAccessibleDescription('Waiting for the live pad to connect in this tab.')
    const doc = padDoc('- [ ] milk')
    pad.swap(doc)
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'milk' })).toBeEnabled())
    expect(screen.getByRole('checkbox', { name: 'milk' })).not.toHaveAttribute('aria-describedby')
    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'milk' }))
    expect(s().notes[id].content).toBe('- [x] milk')
    expect(padText(doc).toString()).toBe('- [x] milk')
  })

  it('stays as it was on the owner’s note after the pad ended', async () => {
    const { store, id, s } = previewOf('- [ ] milk')
    setNotePad(store, id, { id: 'p1', role: 'owner', state: 'closed', endedAt: 1 })
    render(<App />)
    await userEvent.setup().click(await screen.findByRole('checkbox', { name: 'milk' }))
    expect(s().notes[id].content).toBe('- [x] milk')
  })
})

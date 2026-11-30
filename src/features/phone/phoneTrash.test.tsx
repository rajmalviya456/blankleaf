import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { phoneStore } from './phoneStore'

let media: ReturnType<typeof stubMedia>
beforeEach(async () => {
  // The last test's unmount steps back over its history entries a moment later: let that land.
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  history.replaceState(null, '')
  phoneStore.setState({ stack: [], previewByTab: {}, librarySection: 'notes' })
})
afterEach(() => {
  media?.restore()
  toastStore.getState().clear()
})

function setup(titles: string[]) {
  media = stubMedia({ phone: true, touch: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const ids = titles.map((content) => s().newNote({ content }))
  render(<App />)
  return { s, ids, user: userEvent.setup() }
}

describe('a tab’s actions, chosen in the Tabs sheet', () => {
  it('Move to Trash hands focus to the next row’s Close, as ✕ does, not to the sheet', async () => {
    const { s, ids, user } = setup(['alpha', 'beta', 'gamma'])
    act(() => phoneStore.getState().open('tabs'))
    const sheet = await screen.findByRole('dialog', { name: 'Open tabs' })
    await user.click(within(sheet).getByRole('button', { name: 'Actions for beta' }))
    const actions = await screen.findByRole('dialog', { name: 'beta' })
    await user.click(within(actions).getByRole('button', { name: 'Move to Trash' }))
    expect(s().notes[ids[1]].deletedAt).not.toBeNull()
    await waitFor(() =>
      expect(within(sheet).getByRole('button', { name: 'Close gamma' })).toHaveFocus(),
    )
  })

  it('an action that leaves the row in place hands focus back to its ⋯', async () => {
    const { user } = setup(['alpha', 'beta', 'gamma'])
    act(() => phoneStore.getState().open('tabs'))
    const sheet = await screen.findByRole('dialog', { name: 'Open tabs' })
    const more = within(sheet).getByRole('button', { name: 'Actions for beta' })
    await user.click(more)
    const actions = await screen.findByRole('dialog', { name: 'beta' })
    await user.click(within(actions).getByRole('button', { name: 'Move down' }))
    await waitFor(() => expect(more).toHaveFocus())
  })
})

describe('the Library with every note in Trash', () => {
  it('says so, and Show Trash goes to its Trash, with the focus on the list', async () => {
    const { s, ids, user } = setup(['alpha'])
    act(() => s().trashNote(ids[0]))
    act(() => phoneStore.getState().open('library'))
    const lib = await screen.findByRole('dialog', { name: 'Library' })
    expect(within(lib).queryByText('No notes yet.')).toBeNull()
    expect(within(lib).getByText('All your notes are in Trash.')).toBeInTheDocument()
    await user.click(within(lib).getByRole('button', { name: 'Show Trash' }))
    expect(phoneStore.getState()).toMatchObject({ stack: ['library'], librarySection: 'trash' })
    expect(within(lib).getByRole('list', { name: 'Trashed notes' })).toHaveFocus()
  })
})

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import { createAppStore, initStore } from '../../store/store'
import { phoneStore } from '../phone/phoneStore'
import { readabilityStore } from './readabilityStore'

afterEach(() => act(() => readabilityStore.getState().close()))

const LONG =
  'This sentence keeps going and going with many more words than anyone would ever want to read in one breath before stopping for a rest at last.'

function setup(content = `Short one. ${LONG} The end.`) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content })
  render(<App />)
  return { store, id, user: userEvent.setup() }
}

describe('Readability panel', () => {
  it('opens from the palette with the grade, counts and long sentences', async () => {
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent(/Grade \d/)
    expect(panel).toHaveTextContent('3 sentences')
    expect(panel).toHaveTextContent('1 long sentence')
  })

  it('shows no English grade for text in another language, but still counts it', async () => {
    const { store } = setup('La casa es muy bonita. Vamos a la playa mañana por la tarde.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent('Grade: English text only')
    expect(panel).not.toHaveTextContent('Reading ease')
    expect(panel).toHaveTextContent('2 sentences')
  })

  it('highlights long sentences in the note when asked', async () => {
    const { store, user } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(document.querySelector('.np-long-sentence')).toBeNull()
    await user.click(within(panel).getByRole('switch', { name: 'Highlight long sentences' }))
    await waitFor(() => expect(document.querySelector('.np-long-sentence')?.textContent).toBe(LONG))
    await user.click(within(panel).getByRole('button', { name: 'Close readability' }))
    await waitFor(() => expect(document.querySelector('.np-long-sentence')).toBeNull())
  })

  it('the highlight switch has an edge (3:1), so it shows when off', async () => {
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(within(panel).getByRole('switch', { name: 'Highlight long sentences' })).toHaveClass(
      'border',
      'border-border-field',
    )
  })

  it('lists overused words', async () => {
    const { store } = setup('Really good. Really fast. Really simple. Really done.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(within(panel).getByText('really ×4')).toBeInTheDocument()
  })

  it('updates as you write', async () => {
    const { store, id } = setup('One.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent('1 sentence')
    act(() => store.getState().updateContent(id, 'One. Two.'))
    await waitFor(() => expect(panel).toHaveTextContent('2 sentences'))
  })
})

describe('Readability panel on phones', () => {
  let media: ReturnType<typeof stubMedia>
  beforeEach(async () => {
    // The last test's unmount steps back over its history entries two of jsdom's tasks later:
    // let that land, then start on an entry of no sheet's, as a fresh page load does.
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    history.replaceState(null, '')
    phoneStore.setState({ stack: [] })
  })
  afterEach(() => media.restore())
  async function openOnPhone() {
    media = stubMedia({ phone: true })
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    return screen.findByRole('region', { name: 'Readability' })
  }

  it('Close and the highlight switch are big enough to tap', async () => {
    const panel = await openOnPhone()
    expect(within(panel).getByRole('button', { name: 'Close readability' })).toHaveClass(
      'max-sm:size-11',
    )
    // 28px tall, and 8px more above and below that still hit it: 44px.
    expect(within(panel).getByRole('switch', { name: 'Highlight long sentences' })).toHaveClass(
      'max-sm:h-7',
      'max-sm:before:absolute',
      'max-sm:before:-inset-y-2',
    )
  })

  it('sits under the note instead of over it, so it never covers the line being typed', async () => {
    const panel = await openOnPhone()
    const editor = document.querySelector<HTMLElement>('.cm-editor')!
    // In the note's column, after the editor: the editor ends where the panel starts.
    expect(panel).toHaveClass('max-sm:static', 'max-sm:shrink-0')
    expect(panel.parentElement).toHaveClass('flex-col')
    expect(panel.parentElement).toContainElement(editor)
    expect(editor.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // And never more than half of it, however much it has to say.
    expect(panel).toHaveClass('max-sm:max-h-[50%]', 'max-sm:overflow-y-auto')
  })

  it('opened from the Note menu, Back closes it, not the app', async () => {
    media = stubMedia({ phone: true })
    setup()
    // The app's own page, with another before it that Back must not reach.
    history.pushState({ page: 'notes' }, '')
    const start = history.length
    const user = userEvent.setup()
    act(() => phoneStore.getState().open('menu'))
    const menu = await screen.findByRole('dialog', { name: 'Note menu' })
    await user.click(within(menu).getByRole('button', { name: 'Readability…' }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(phoneStore.getState().stack).toHaveLength(1)
    expect(history.length).toBe(start + 1)
    await act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(readabilityStore.getState().noteId).toBeNull()
    expect(panel).not.toBeInTheDocument()
    expect(phoneStore.getState().stack).toEqual([])
    expect(history.state).toEqual({ page: 'notes' })
  })

  it('left open in the laptop layout, Back closes it once the phone layout is back', async () => {
    media = stubMedia({ phone: false })
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    await screen.findByRole('region', { name: 'Readability' })
    history.pushState({ page: 'notes' }, '')
    media.set({ phone: true })
    expect(await screen.findByRole('region', { name: 'Readability' })).toBeInTheDocument()
    await act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(readabilityStore.getState().noteId).toBeNull()
    expect(history.state).toEqual({ page: 'notes' })
  })
})

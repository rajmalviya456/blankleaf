import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { tagsStore } from '../tags/tagsStore'
import { phoneStore } from './phoneStore'
import { useAppDialogsOnStack } from './useAppDialogsOnStack'

describe('app dialogs on the phone’s back stack', () => {
  it('the phone layout doesn’t redraw for each letter typed in the palette or each save', () => {
    const store = initStore(createAppStore())
    let renders = 0
    function Shell() {
      renders++
      useAppDialogsOnStack()
      return null
    }
    render(<Shell />)
    act(() => store.getState().setUi({ paletteOpen: true }))
    const before = renders
    act(() => store.getState().setUi({ paletteQuery: 'set' }))
    act(() => store.getState().setSaveStatus('saving'))
    act(() => store.getState().setSaveStatus('saved'))
    expect(renders).toBe(before)
  })
})

describe('turning the phone (phone and laptop layouts)', () => {
  let media: ReturnType<typeof stubMedia>
  beforeEach(async () => {
    // The last test's unmount steps back over its history entries two of jsdom's tasks later:
    // let that land, then start on an entry of no sheet's, as a fresh page load does.
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    history.replaceState(null, '')
    phoneStore.setState({ stack: [] })
  })
  afterEach(() => {
    media?.restore()
    act(() => tagsStore.getState().close())
  })
  function setup() {
    media = stubMedia({ phone: true })
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const id = s().newNote({ content: 'alpha' })
    render(<App />)
    return { s, id, user: userEvent.setup() }
  }
  /** Press Back and wait for the browser's popstate (jsdom fires it a moment later) to land. */
  const back = async () =>
    act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })

  it('keeps Settings open in the laptop layout; back on the phone, Back still closes it', async () => {
    const { s } = setup()
    act(() => s().setUi({ settingsOpen: true }))
    await screen.findByRole('dialog', { name: 'Settings' })
    media.set({ phone: false })
    expect(s().ui.settingsOpen).toBe(true)
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    // Only the Back bookkeeping went with the phone layout.
    expect(phoneStore.getState().stack).toEqual([])
    await waitFor(() => expect(history.state).toBeNull())
    media.set({ phone: true })
    expect(phoneStore.getState().stack).toEqual([{ kind: 'app', id: 'settings' }])
    await back()
    expect(s().ui.settingsOpen).toBe(false)
  })

  it('keeps Tags open, and what was typed in it', async () => {
    const { s, id, user } = setup()
    act(() => tagsStore.getState().open(id))
    await user.type(await screen.findByRole('textbox', { name: 'Add a tag' }), 'groceries')
    media.set({ phone: false })
    expect(tagsStore.getState().noteId).toBe(id)
    const box = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Add a tag' })
    // The same dialog, carried over: still being typed, not yet a tag.
    expect(box).toHaveValue('groceries')
    expect(s().notes[id].tags ?? []).not.toContain('groceries')
    // Still in the box, the caret after the last letter: nothing selected for the next key to wipe.
    expect(box).toHaveFocus()
    expect(box.selectionStart).toBe(9)
    expect(box.selectionEnd).toBe(9)
  })

  it('keeps focus where it was in Settings, not in the note behind it, either way round', async () => {
    const { s, id, user } = setup()
    act(() => s().setUi({ settingsOpen: true }))
    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    const theme = within(dialog).getByRole('radio', { name: 'System' })
    act(() => theme.focus())
    const note = () => document.querySelector('.cm-content')
    const frame = () => act(() => new Promise((r) => requestAnimationFrame(r)))
    for (const phone of [false, true]) {
      media.set({ phone })
      await frame()
      expect(note()).toBeInTheDocument()
      expect(note()).not.toHaveFocus()
      // The same option, not one drawn again in its place.
      expect(theme).toHaveFocus()
    }
    // Typing stays out of the note.
    await user.keyboard('x')
    expect(s().notes[id].content).toBe('alpha')
  })
})

import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../src/app/App'
import type { Note } from '../src/domain/types'
import { createAppStore, initStore, type AppStore } from '../src/store/store'
import { stubMedia } from './media'

/**
 * The whole app on a fresh store, with one new note open: `note` is its content, or the fields to
 * give it. `media` first stubs the screen (a phone, a touch screen…) for the test.
 */
export function renderApp(
  note: Partial<Note> | string = {},
  { media }: { media?: Parameters<typeof stubMedia>[0] } = {},
) {
  if (media) stubMedia(media)
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote(typeof note === 'string' ? { content: note } : note)
  render(<App />)
  return { store, s, id, user: userEvent.setup() }
}

/** Opens Settings, as its menu item does, and returns its dialog once it shows. */
export async function openSettings(s: () => AppStore): Promise<HTMLElement> {
  act(() => s().setUi({ settingsOpen: true }))
  return screen.findByRole('dialog', { name: 'Settings' })
}

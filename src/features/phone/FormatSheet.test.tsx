import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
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
afterEach(() => media?.restore())
/** Press Back and wait for the browser's popstate (jsdom fires it a moment later) to land. */
const back = async () =>
  act(async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    history.back()
    await popped
    await new Promise((r) => setTimeout(r, 0))
  })

function setup() {
  media = stubMedia({ phone: true, touch: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote()
  s().updateContent(id, 'alpha')
  s().setLanguage(id, 'plaintext')
  render(<App />)
  return { s, id, user: userEvent.setup() }
}
const openFormat = async () => {
  act(() => phoneStore.getState().open('format'))
  return screen.findByRole('dialog', { name: 'Format' })
}

describe('Format sheet', () => {
  it('each opening starts with no filter: Back after a search doesn’t keep it', async () => {
    const { user } = setup()
    let sheet = await openFormat()
    await user.type(within(sheet).getByRole('searchbox', { name: 'Find a format' }), 'zzz')
    await back()
    expect(phoneStore.getState().stack).toEqual([])
    sheet = await openFormat()
    expect(within(sheet).getByRole('searchbox', { name: 'Find a format' })).toHaveValue('')
    expect(within(sheet).getByRole('button', { name: /^Plain text/ })).toBeInTheDocument()
  })

  it('says so when no format matches', async () => {
    const { user } = setup()
    const sheet = await openFormat()
    const box = within(sheet).getByRole('searchbox', { name: 'Find a format' })
    await user.type(box, 'zzz')
    expect(within(sheet).queryAllByRole('button')).toHaveLength(0)
    expect(within(sheet).getByRole('status')).toHaveTextContent('No format matches “zzz”')
    await user.clear(box)
    await user.type(box, 'pyth')
    expect(within(sheet).getByRole('status')).toHaveTextContent(/^$/)
  })

  it('marks the note’s current format as pressed, the rest not', async () => {
    const { s, id, user } = setup()
    let sheet = await openFormat()
    expect(within(sheet).getByRole('button', { name: /^Plain text/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(sheet).getByRole('button', { name: /^Python/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(within(sheet).getAllByRole('button', { pressed: true })).toHaveLength(1)
    await user.click(within(sheet).getByRole('button', { name: /^Python/ }))
    expect(s().notes[id].language).toBe('python')
    sheet = await openFormat()
    expect(within(sheet).getByRole('button', { name: /^Python/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

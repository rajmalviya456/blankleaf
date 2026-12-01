/** Live pad actions wherever Share is: phone menus, the note list's row menu, and Back on phones. */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import type { PadRow } from '../../db/db'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { phoneStore } from '../phone/phoneStore'
import { tabActionItems } from '../phone/tabActions'
import { NoteRowMenu } from '../sidebar/NoteRowMenu'
import type { PadHost } from './padHost'
import { padStore, setPadHost } from './padStore'

const NONE: PadRow[] = []
const NO_PEERS: never[] = []
let media: ReturnType<typeof stubMedia> | undefined
beforeEach(async () => {
  // The last test's unmount steps back over its history entries a moment later: let that land.
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  history.replaceState(null, '')
  phoneStore.setState({ stack: [], previewByTab: {}, librarySection: 'notes' })
})
afterEach(() => {
  media?.restore()
  media = undefined
  act(() => padStore.setState({ dialog: null, busy: false }))
  setPadHost(null)
})

function phone(pad?: NotePad) {
  media = stubMedia({ phone: true, touch: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: 'q1', title: 'Interview', ...(pad && { pad }) })
  render(<App />)
  return { s, id, user: userEvent.setup() }
}

const back = async () =>
  act(async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    history.back()
    await popped
    await new Promise((r) => setTimeout(r, 0))
  })

describe('live pads on phones', () => {
  it('the note menu starts a pad next to Share', async () => {
    const { id, user } = phone()
    act(() => phoneStore.getState().open('menu'))
    const menu = await screen.findByRole('dialog', { name: 'Note menu' })
    const names = within(menu)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim())
    expect(names.indexOf('Start live pad…')).toBe(names.indexOf('Share via link…') + 1)
    await user.click(within(menu).getByRole('button', { name: 'Start live pad…' }))
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'start' })
  })

  it('a tab’s action sheet offers Stop on the owner’s pad and Leave on a guest’s', () => {
    const store = initStore(createAppStore())
    const owner = store.getState().newNote({ pad: { id: 'p1', role: 'owner', state: 'live' } })
    const guest = store.getState().newNote({ pad: { id: 'p2', role: 'guest', state: 'live' } })
    const left = store.getState().newNote({ pad: { id: 'p3', role: 'guest', state: 'left' } })
    const labels = (id: string) => tabActionItems(id).map((i) => i.label)
    expect(labels(owner)).toContain('Stop live pad…')
    expect(labels(guest)).toContain('Leave pad…')
    expect(labels(left).filter((l) => /pad/.test(l))).toEqual([])
    tabActionItems(guest)
      .find((i) => i.label === 'Leave pad…')!
      .onSelect()
    expect(padStore.getState().dialog).toEqual({ noteId: guest, mode: 'leave' })
  })

  it('the Library’s row and the shares sheet show live pads even with no shares', async () => {
    const { id, user } = phone({ id: 'p1', role: 'owner', state: 'live' })
    const rows = [{ id: 'p1', noteId: id, role: 'owner', state: 'live', exp: 0 } as PadRow]
    act(() =>
      setPadHost({
        active: () => rows,
        subscribe: () => () => {},
        messageFor: () => '',
        // The pad note's status, shown above it.
        status: () => null,
        peers: () => NO_PEERS,
      } as unknown as PadHost),
    )
    act(() => phoneStore.getState().open('library'))
    const lib = await screen.findByRole('dialog', { name: 'Library' })
    await user.click(within(lib).getByRole('button', { name: '1 live pad' }))
    const sheet = await screen.findByRole('dialog', { name: 'Active shares' })
    await user.click(within(sheet).getByRole('button', { name: 'Stop live pad Interview' }))
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'stop' })
  })

  it('Back closes the pad dialog, but not while a pad is starting', async () => {
    const { id } = phone()
    let finish = () => {}
    setPadHost({
      getName: () => 'Ada',
      subscribe: () => () => {},
      active: () => NONE,
      start: vi.fn(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ padId: 'p1', link: 'https://x.dev/#/p/L', message: 'M' })
          }),
      ),
    } as unknown as PadHost)
    act(() => padStore.getState().open(id, 'start'))
    await screen.findByRole('dialog', { name: /start live pad/i })
    await waitFor(() =>
      expect(phoneStore.getState().stack).toContainEqual({ kind: 'app', id: 'pad' }),
    )
    await back()
    expect(padStore.getState().dialog).toBeNull()

    act(() => padStore.getState().open(id, 'start'))
    const dialog = await screen.findByRole('dialog', { name: /start live pad/i })
    await waitFor(() =>
      expect(phoneStore.getState().stack).toContainEqual({ kind: 'app', id: 'pad' }),
    )
    await userEvent.setup().click(within(dialog).getByRole('button', { name: /^start live pad$/i }))
    expect(padStore.getState().busy).toBe(true)
    await back()
    expect(padStore.getState().dialog).not.toBeNull()
    // It keeps its place, so Back closes it once the pad has started.
    await waitFor(() =>
      expect(phoneStore.getState().stack).toContainEqual({ kind: 'app', id: 'pad' }),
    )
    await act(async () => finish())
    expect(await within(dialog).findByRole('textbox', { name: 'Link' })).toBeInTheDocument()
    await back()
    await waitFor(() => expect(padStore.getState().dialog).toBeNull())
  })
})

describe('the note list’s row menu', () => {
  it('offers the note’s pad action next to Share', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ pad: { id: 'p1', role: 'owner', state: 'live' } })
    const user = userEvent.setup()
    render(
      <NoteRowMenu
        note={store.getState().notes[id]}
        title="Interview"
        onOpen={() => {}}
        onTrash={() => {}}
        focusAfterTrash={() => null}
        open
        onOpenChange={() => {}}
      />,
    )
    const menu = await screen.findByRole('menu')
    const names = within(menu)
      .getAllByRole('menuitem')
      .map((el) => el.textContent?.trim())
    expect(names.indexOf('Stop live pad…')).toBe(names.indexOf('Share via link…') + 1)
    await user.click(within(menu).getByRole('menuitem', { name: 'Stop live pad…' }))
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'stop' })
  })
})

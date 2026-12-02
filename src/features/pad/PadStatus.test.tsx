import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { Rail } from '../../app/layout/Rail'
import { SidePanel } from '../../app/layout/SidePanel'
import { StatusBar } from '../../app/layout/StatusBar'
import type { PadRow } from '../../db/db'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { colorFor } from './colors'
import type { PadHost } from './padHost'
import { setPadHost } from './padStore'
import type { PadPeer, PadStatus } from './session'

const NONE: PadRow[] = []

/** A pad host with one pad's status and people, which a test changes as it goes. */
function fakeHost(status: PadStatus | null, peers: PadPeer[] = []) {
  const subs = new Set<() => void>()
  const now = { status, peers }
  const host = {
    status: () => now.status,
    peers: () => now.peers,
    getName: () => 'Bea',
    active: () => NONE,
    subscribe(cb: () => void) {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
  } as unknown as PadHost
  act(() => setPadHost(host))
  return {
    set(next: { status?: PadStatus | null; peers?: PadPeer[] }) {
      Object.assign(now, next)
      act(() => subs.forEach((cb) => cb()))
    },
  }
}

const peer = (clientId: number, name: string, more: Partial<PadPeer> = {}): PadPeer => ({
  clientId,
  name,
  color: '#2563eb',
  owner: false,
  self: false,
  ...more,
})

const PEOPLE = [
  peer(1, 'Bea', { self: true }),
  peer(2, 'Ada', { owner: true, color: '#dc2626' }),
  peer(3, 'Cy', { color: '#15803d' }),
]

function bar(pad?: NotePad) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content: 'q1', title: 'Interview', ...(pad && { pad }) })
  render(<StatusBar />)
  return { store, id, bar: () => screen.getByRole('contentinfo', { name: /status bar/i }) }
}

let media: ReturnType<typeof stubMedia> | undefined
afterEach(() => {
  media?.restore()
  media = undefined
  setPadHost(null)
})

describe('pad status in the status bar', () => {
  it('shows "Live · 3 here" and opens a people list with (you) and (owner)', async () => {
    fakeHost({ s: 'live', peers: 2 }, PEOPLE)
    bar({ id: 'p1', role: 'guest', state: 'live' })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Live · 3 here' }))
    const people = await screen.findByRole('dialog', { name: 'People here' })
    const rows = within(people)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(rows).toEqual(['Bea (you)', 'Ada (owner)', 'Cy'])
  })

  it('counts everyone in the list, you too, even before their names arrive', async () => {
    fakeHost({ s: 'live', peers: 2 }, [peer(1, 'Bea', { self: true })])
    bar({ id: 'p1', role: 'owner', state: 'live' })
    expect(await screen.findByRole('button', { name: 'Live · 3 here' })).toBeInTheDocument()
  })

  it('the people button and list are reachable by keyboard and the list closes on Escape', async () => {
    fakeHost({ s: 'live', peers: 2 }, PEOPLE)
    bar({ id: 'p1', role: 'guest', state: 'live' })
    const user = userEvent.setup()
    const button = await screen.findByRole('button', { name: 'Live · 3 here' })
    act(() => button.focus())
    await user.keyboard('{Enter}')
    const people = await screen.findByRole('dialog', { name: 'People here' })
    expect(people.contains(document.activeElement)).toBe(true)
    expect(within(people).getByRole('list', { name: 'People in this pad' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'People here' })).toBeNull()
    expect(button).toHaveFocus()
  })

  it('shows waiting, offline and ended as the pad goes', async () => {
    const host = fakeHost({ s: 'waiting' }, [peer(1, 'Bea', { self: true })])
    const { store, id, bar: b } = bar({ id: 'p1', role: 'guest', state: 'live' })
    expect(await screen.findByRole('button', { name: 'Waiting for someone…' })).toBeVisible()
    host.set({ status: { s: 'offline' } })
    expect(b()).toHaveTextContent('Offline: edits saved, will sync')
    host.set({ status: { s: 'closed', at: 5 } })
    expect(b()).toHaveTextContent('Sharing ended')
    act(() =>
      store.setState((st) => ({
        notes: {
          ...st.notes,
          [id]: { ...st.notes[id], pad: { id: 'p1', role: 'guest', state: 'closed', endedAt: 5 } },
        },
      })),
    )
    expect(b()).toHaveTextContent('Sharing ended')
  })

  it('shows "Sharing ended" on a guest’s copy before the pad feature loads', async () => {
    const { bar: b } = bar({ id: 'p1', role: 'guest', state: 'left', endedAt: 5 })
    expect(await within(b()).findByText('Sharing ended')).toBeVisible()
  })

  it('shows nothing for an ordinary note, or the owner’s note after the pad ended', async () => {
    fakeHost({ s: 'live', peers: 1 }, PEOPLE)
    const { store, id, bar: b } = bar()
    expect(b()).not.toHaveTextContent(/Live ·|Waiting for someone|Sharing ended/)
    act(() =>
      store.setState((st) => ({
        notes: {
          ...st.notes,
          [id]: { ...st.notes[id], pad: { id: 'p1', role: 'owner', state: 'closed', endedAt: 5 } },
        },
      })),
    )
    // Its code has downloaded, and shows nothing.
    await act(async () => void (await import('./padUi')))
    expect(b()).not.toHaveTextContent(/Live ·|Waiting for someone|Sharing ended/)
  })

  it('people rows are at least 44px tall', async () => {
    fakeHost({ s: 'live', peers: 2 }, PEOPLE)
    bar({ id: 'p1', role: 'guest', state: 'live' })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Live · 3 here' }))
    const people = await screen.findByRole('dialog', { name: 'People here' })
    for (const row of within(people).getAllByRole('listitem')) expect(row).toHaveClass('min-h-11')
  })

  it('fits all 8 people a pad can hold, and the list takes the focus when it scrolls', async () => {
    const eight = [
      peer(1, 'Bea', { self: true }),
      ...['Ada', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal'].map((n, i) => peer(i + 2, n)),
    ]
    fakeHost({ s: 'live', peers: 7 }, eight)
    bar({ id: 'p1', role: 'guest', state: 'live' })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Live · 8 here' }))
    const list = await screen.findByRole('list', { name: 'People in this pad' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(8)
    // 8 rows of 44px (352px) plus padding fit in 24rem (384px), or 70% of a short screen.
    expect(list).toHaveClass('max-h-[min(24rem,70vh)]')
    // Fits: nothing to scroll, so it isn't a stop for the keyboard.
    expect(list).not.toHaveAttribute('tabindex')
    await user.keyboard('{Escape}')

    // A screen too short for everyone: the list scrolls, and the keyboard can reach it.
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(360)
    const short = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
    await user.click(screen.getByRole('button', { name: 'Live · 8 here' }))
    const scrolling = await screen.findByRole('list', { name: 'People in this pad' })
    expect(scrolling).toHaveAttribute('tabindex', '0')
    tall.mockRestore()
    short.mockRestore()
  })

  it('draws each color itself, and tells apart people with the same name', async () => {
    fakeHost({ s: 'live', peers: 2 }, [
      peer(1, 'Guest', { self: true }),
      peer(2, 'Guest', { color: 'url(https://example.com/x)' }),
      peer(3, 'Guest'),
    ])
    bar({ id: 'p1', role: 'guest', state: 'live' })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Live · 3 here' }))
    const people = await screen.findByRole('dialog', { name: 'People here' })
    const rows = within(people).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['Guest (you)', 'Guest (2)', 'Guest (3)'])
    const dot = rows[1].querySelector<HTMLElement>('[aria-hidden]')!
    expect(dot.style.backgroundColor).not.toContain('url')
    expect(dot).toHaveStyle({ backgroundColor: colorFor(2) })
  })

  it('on a phone, the status and people list show above the note', async () => {
    media = stubMedia({ phone: true, touch: true })
    fakeHost({ s: 'live', peers: 2 }, PEOPLE)
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'q1', pad: { id: 'p1', role: 'guest', state: 'live' } })
    render(<App />)
    const main = screen.getByRole('main')
    await userEvent
      .setup()
      .click(await within(main).findByRole('button', { name: 'Live · 3 here' }))
    expect(await screen.findByRole('dialog', { name: 'People here' })).toBeInTheDocument()
  })
})

describe('the live badge in the notes list', () => {
  it('marks live pads, and not ordinary notes or ended pads', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    s().newNote({ content: 'plain', title: 'Plain' })
    s().newNote({ content: 'a', title: 'Owned', pad: { id: 'p1', role: 'owner', state: 'live' } })
    s().newNote({ content: 'b', title: 'Joined', pad: { id: 'p2', role: 'guest', state: 'live' } })
    s().newNote({ content: 'c', title: 'Ended', pad: { id: 'p3', role: 'guest', state: 'closed' } })
    render(
      <>
        <Rail />
        <SidePanel />
      </>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Notes' }))
    const list = screen.getByRole('list', { name: 'Notes' })
    const row = (title: string) =>
      within(list)
        .getAllByRole('button')
        .find((b) => b.querySelector('[title]')?.getAttribute('title') === title)!
    expect(row('Owned')).toHaveAccessibleName(/^Owned,? live pad/)
    expect(row('Joined')).toHaveAccessibleName(/^Joined,? live pad/)
    expect(row('Plain')).not.toHaveAccessibleName(/live pad/)
    expect(row('Ended')).not.toHaveAccessibleName(/live pad/)
    expect(within(row('Owned')).getByText('Live')).toBeVisible()
  })
})

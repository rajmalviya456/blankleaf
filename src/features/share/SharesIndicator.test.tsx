import type { EditorView } from '@codemirror/view'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PadRow, ShareRow } from '../../db/db'
import { createAppStore, initStore } from '../../store/store'
import type { PadHost } from '../pad/padHost'
import { setPadHost } from '../pad/padStore'
import { setActiveView } from '../editor/activeView'
import { toastStore } from '../../ui/toast'
import type { ShareHost } from './host'
import { SharesIndicator } from './SharesIndicator'
import { setShareHost } from './shareStore'

const row = (patch: Partial<ShareRow>): ShareRow => ({
  id: crypto.randomUUID(),
  noteId: 'n',
  title: 'plans',
  keyB64: 'k',
  exp: 1,
  peerId: 'p',
  readTokenHash: 'h',
  password: 'kq7m-x3vr-p9tz',
  iv: '',
  ciphertext: '',
  createdAt: Date.now(),
  expiresAt: Date.now() + 247_000,
  opens: 0,
  lastOpenedAt: null,
  failures: 0,
  coolDownUntil: 0,
  coolDownMs: 30_000,
  stopped: false,
  ...patch,
})

function fakeHost(initial: ShareRow[]) {
  let rows = initial
  let reconnecting: readonly string[] = []
  const listeners = new Set<() => void>()
  const host = {
    active: () => rows,
    reconnecting: () => reconnecting,
    setReconnecting(ids: string[]) {
      reconnecting = ids
      listeners.forEach((cb) => cb())
    },
    subscribe: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    messageFor: (r: ShareRow) => `MESSAGE for ${r.title} Password: ${r.password}`,
    linkFor: () => 'link',
    stop: vi.fn(async (id: string) => {
      rows = rows.filter((r) => r.id !== id)
      listeners.forEach((cb) => cb())
    }),
    set(next: ShareRow[]) {
      rows = next
      listeners.forEach((cb) => cb())
    },
  }
  setShareHost(host as unknown as ShareHost)
  return host
}

beforeEach(() => toastStore.getState().clear())
afterEach(() => {
  setShareHost(null)
  setPadHost(null)
  vi.useRealTimers()
})

describe('SharesIndicator', () => {
  it('hidden with no shares; shows count and soonest time left', () => {
    const host = fakeHost([])
    const { container } = render(<SharesIndicator />)
    expect(container).toBeEmptyDOMElement()
    act(() => host.set([row({ expiresAt: Date.now() + 247_000 })]))
    expect(screen.getByRole('button', { name: /sharing 1 note/i })).toHaveTextContent(
      /4:0[67] left/,
    )
    act(() =>
      host.set([row({ expiresAt: Date.now() + 52_000 }), row({ expiresAt: Date.now() + 900_000 })]),
    )
    expect(screen.getByRole('button', { name: /sharing 2 notes/i })).toHaveTextContent(
      /next ends in 0:5[12]/,
    )
  })

  it('indicator and each popover row tick every second, bars shrinking', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    fakeHost([row({})])
    render(<SharesIndicator />)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const button = screen.getByRole('button', { name: /sharing 1 note/i })
    const before = button.textContent
    act(() => void vi.advanceTimersByTime(1000))
    expect(button.textContent).not.toBe(before)
    await user.click(button)
    const pop = await screen.findByRole('dialog', { name: /active shares/i })
    const bar = within(pop).getByRole('progressbar')
    const w1 = parseFloat(bar.style.width)
    act(() => void vi.advanceTimersByTime(5000))
    expect(parseFloat(bar.style.width)).toBeLessThan(w1)
  })

  it('lists every active share with opens; Copy message includes the stored password', async () => {
    fakeHost([
      row({ title: 'plans', opens: 2, lastOpenedAt: Date.now() - 60_000 }),
      row({ title: 'logs', opens: 0 }),
    ])
    render(<SharesIndicator />)
    const user = userEvent.setup()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await user.click(screen.getByRole('button', { name: /sharing 2 notes/i }))
    const pop = await screen.findByRole('dialog', { name: /active shares/i })
    expect(within(pop).getByText('plans')).toBeInTheDocument()
    expect(within(pop).getByText('logs')).toBeInTheDocument()
    expect(within(pop).getByText(/opened 2 times/i)).toBeInTheDocument()
    expect(within(pop).getByText(/not opened yet/i)).toBeInTheDocument()
    await user.click(within(pop).getAllByRole('button', { name: /copy message/i })[0])
    expect(writeText).toHaveBeenCalledWith('MESSAGE for plans Password: kq7m-x3vr-p9tz')
  })

  it('stop from the popover ends the share and shows a toast', async () => {
    const host = fakeHost([row({ title: 'plans' })])
    render(<SharesIndicator />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /sharing 1 note/i }))
    const pop = await screen.findByRole('dialog', { name: /active shares/i })
    await user.click(within(pop).getByRole('button', { name: /stop sharing/i }))
    expect(host.stop).toHaveBeenCalled()
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/share ended/i)
  })

  it('Stop sharing hands focus to the next share, then to the note once none are left', async () => {
    fakeHost([row({ title: 'plans' }), row({ title: 'logs' })])
    const note = document.createElement('textarea')
    document.body.append(note)
    setActiveView({ focus: () => note.focus() } as unknown as EditorView)
    try {
      render(<SharesIndicator />)
      const user = userEvent.setup()
      await user.click(screen.getByRole('button', { name: /sharing 2 notes/i }))
      const pop = await screen.findByRole('dialog', { name: /active shares/i })
      await user.click(within(pop).getAllByRole('button', { name: /stop sharing/i })[0])
      const left = within(pop).getByRole('button', { name: /stop sharing/i })
      await waitFor(() => expect(document.activeElement).not.toBe(document.body))
      expect(left).toHaveFocus()
      await user.click(left)
      await waitFor(() => expect(note).toHaveFocus())
    } finally {
      setActiveView(null)
      note.remove()
    }
  })

  it('says when a share can’t be reached because this window is reconnecting', async () => {
    const r = row({ title: 'plans' })
    const host = fakeHost([r])
    render(<SharesIndicator />)
    act(() => host.setReconnecting([r.id]))
    const button = screen.getByRole('button', { name: 'Sharing 1 note · reconnecting…' })
    await userEvent.setup().click(button)
    const pop = await screen.findByRole('dialog', { name: /active shares/i })
    expect(within(pop).getByText(/reconnecting/i)).toBeInTheDocument()
    act(() => host.setReconnecting([]))
    expect(screen.getByRole('button', { name: /sharing 1 note · 4:0\d left/i })).toBeInTheDocument()
    expect(within(pop).queryByText(/reconnecting/i)).toBeNull()
  })

  it('shows the owner’s live pads too, even with no shares, once the pad host loads', async () => {
    fakeHost([])
    const store = initStore(createAppStore())
    const noteId = store.getState().newNote({ content: 'q1', title: 'Interview' })
    const owned = { id: 'p1', noteId, role: 'owner', state: 'live', exp: 0 } as PadRow
    // A pad joined as a guest isn't this browser's to stop: not listed.
    const joined = { id: 'p2', noteId: 'other', role: 'guest', state: 'live', exp: 0 } as PadRow
    // The same array until something changes, as the real host's.
    const rows = [owned, joined]
    render(<SharesIndicator />)
    expect(screen.queryByRole('button')).toBeNull()
    act(() =>
      setPadHost({
        active: () => rows,
        subscribe: () => () => {},
        messageFor: () => '',
      } as unknown as PadHost),
    )
    const trigger = screen.getByRole('button', { name: '1 live pad' })
    await userEvent.setup().click(trigger)
    const popover = await screen.findByRole('dialog', { name: 'Active shares' })
    expect(within(popover).getByRole('button', { name: 'Stop live pad Interview' })).toBeVisible()
    expect(within(popover).queryByRole('button', { name: /other/ })).toBeNull()
  })
})

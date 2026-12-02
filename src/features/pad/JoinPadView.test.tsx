import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { BrokenPadLink, JoinPadView } from './JoinPadView'
import type { PadLinkParts } from './link'
import type { JoinResult, PadHost, PadPresence } from './padHost'
import { showJoinPad } from './joinPadPage'
import { setPadHost } from './padStore'
import type { PadStatus } from './session'

afterEach(() => setPadHost(null))

const parts = (hasPassword = false): PadLinkParts => ({
  key: new Uint8Array(32).fill(1),
  exp: 0,
  hasPassword,
  ownerPub: new Uint8Array(32).fill(2),
})

type Join = PadHost['join']

function fakeHost(join: Join, name = 'Guest', has: PadPresence = null) {
  const host = {
    join: vi.fn(join),
    getName: () => name,
    has: vi.fn(async () => has),
  } as unknown as PadHost & {
    join: ReturnType<typeof vi.fn<Join>>
  }
  setPadHost(host)
  return host
}

/** Keeps trying (reporting `statuses`) until its signal aborts, as the host does. */
const keepsTrying =
  (...statuses: PadStatus[]): Join =>
  (_p, _pw, _n, signal, onStatus) =>
    new Promise<JoinResult>((_resolve, reject) => {
      for (const s of statuses) onStatus?.(s)
      signal?.addEventListener('abort', () =>
        reject(new DOMException('Join aborted', 'AbortError')),
      )
    })

function setup(p = parts()) {
  const onJoined = vi.fn()
  const onCancel = vi.fn()
  const user = userEvent.setup()
  const view = render(<JoinPadView parts={p} onJoined={onJoined} onCancel={onCancel} />)
  return { onJoined, onCancel, user, view }
}

const dialog = () => screen.findByRole('dialog', { name: /join live pad/i })

describe('JoinPadView', () => {
  it('asks for a name (remembered, default "Guest") and a password only when the link has one', async () => {
    fakeHost(keepsTrying())
    const t = setup()
    const d = await dialog()
    const name = await within(d).findByRole('textbox', { name: /your name/i })
    await waitFor(() => expect(name).toHaveValue('Guest'))
    expect(name).toHaveFocus()
    expect(within(d).queryByLabelText(/^password$/i)).toBeNull()
    t.view.unmount()

    fakeHost(keepsTrying(), 'Ada')
    setup(parts(true))
    const d2 = await dialog()
    await waitFor(() =>
      expect(within(d2).getByRole('textbox', { name: /your name/i })).toHaveValue('Ada'),
    )
    const pw = within(d2).getByLabelText(/^password$/i)
    expect(pw).toHaveAttribute('type', 'password')
    // Nothing typed yet: Join waits for a password, though any length is tried.
    expect(within(d2).getByRole('button', { name: 'Join' })).toBeDisabled()
  })

  it('joins with the name and password typed', async () => {
    const host = fakeHost(keepsTrying())
    const t = setup(parts(true))
    const d = await dialog()
    const name = within(d).getByRole('textbox', { name: /your name/i })
    await waitFor(() => expect(name).toHaveValue('Guest'))
    await t.user.clear(name)
    await t.user.type(name, 'Grace')
    await t.user.type(within(d).getByLabelText(/^password$/i), 'short')
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    expect(host.join).toHaveBeenCalledWith(
      expect.objectContaining({ hasPassword: true }),
      'short',
      'Grace',
      expect.any(AbortSignal),
      expect.any(Function),
    )
  })

  it('Join while nobody is online shows the waiting message and keeps trying', async () => {
    const host = fakeHost(keepsTrying({ s: 'connecting' }, { s: 'waiting' }))
    const t = setup()
    const d = await dialog()
    await waitFor(() =>
      expect(within(d).getByRole('textbox', { name: /your name/i })).toHaveValue('Guest'),
    )
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    expect(await within(d).findByText('Waiting for someone in this pad…')).toBeInTheDocument()
    // Announced politely.
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for someone in this pad…')
    expect(host.join).toHaveBeenCalledTimes(1)
    const signal = host.join.mock.calls[0][3]!
    expect(signal.aborted).toBe(false)
    // Cancel stops trying.
    await t.user.click(within(d).getByRole('button', { name: 'Cancel' }))
    expect(signal.aborted).toBe(true)
    expect(t.onCancel).toHaveBeenCalled()
    expect(t.onJoined).not.toHaveBeenCalled()
  })

  it('leaving the view stops trying', async () => {
    const host = fakeHost(keepsTrying({ s: 'waiting' }))
    const t = setup()
    const d = await dialog()
    await waitFor(() =>
      expect(within(d).getByRole('textbox', { name: /your name/i })).toHaveValue('Guest'),
    )
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    await within(d).findByText('Waiting for someone in this pad…')
    t.view.unmount()
    expect(host.join.mock.calls[0][3]!.aborted).toBe(true)
  })

  it.each([
    ['full', /full right now \(8 people\)\. Blankleaf will keep trying\./],
    ['closed', /This pad was closed by its owner\./],
    ['too-large', /This pad reached its 5 MB limit\./],
    // As the share receiver says it.
    ['wrong-password', /That password isn’t right/i],
    ['expired', /expired/i],
    ['blocked', /block direct connections/i],
    ['unavailable', /Couldn’t reach the sharing service/i],
    ['corrupt', /damaged/i],
  ] as const)('shows %s', async (reason, text) => {
    fakeHost(
      reason === 'full'
        ? keepsTrying({ s: 'full' })
        : async () => ({
            ok: false,
            reason,
            ...(reason === 'wrong-password' && { retryAt: Date.now() + 30_000 }),
          }),
    )
    const t = setup(parts(reason === 'wrong-password'))
    const d = await dialog()
    await waitFor(() =>
      expect(within(d).getByRole('textbox', { name: /your name/i })).toHaveValue('Guest'),
    )
    if (reason === 'wrong-password') await t.user.type(within(d).getByLabelText(/^password$/i), 'x')
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    expect(await within(d).findByText(text)).toBeInTheDocument()
    expect(t.onJoined).not.toHaveBeenCalled()
  })

  it('a closed pad leaves only the way back to the notes, with focus on it', async () => {
    fakeHost(async () => ({ ok: false, reason: 'closed' }))
    const t = setup()
    const d = await dialog()
    await waitFor(() =>
      expect(within(d).getByRole('textbox', { name: /your name/i })).toHaveValue('Guest'),
    )
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    await within(d).findByText('This pad was closed by its owner.')
    expect(within(d).queryByRole('button', { name: 'Join' })).toBeNull()
    const back = within(d).getByRole('button', { name: 'Go to my notes' })
    expect(back).toHaveFocus()
    await t.user.click(back)
    expect(t.onCancel).toHaveBeenCalled()
  })

  it('a wrong password is linked to its field, with the cool-down counting down', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const host = fakeHost(async () => ({
        ok: false,
        reason: 'wrong-password',
        retryAt: Date.now() + 30_000,
      }))
      const t = setup(parts(true))
      const d = await dialog()
      const pw = within(d).getByLabelText(/^password$/i)
      await t.user.type(pw, 'nope')
      await t.user.click(within(d).getByRole('button', { name: 'Join' }))
      await within(d).findByText(/That password isn’t right/)
      expect(pw).toHaveAttribute('aria-invalid', 'true')
      expect(pw).toHaveAccessibleDescription(/That password isn’t right.*Try again in 0:30/)
      expect(pw).toHaveFocus()
      const join = within(d).getByRole('button', { name: 'Join' })
      expect(join).toBeDisabled()
      await act(async () => vi.advanceTimersByTime(31_000))
      expect(join).toBeEnabled()
      expect(host.join).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a pad still cooling down after earlier wrong passwords says to wait', async () => {
    fakeHost(async () => ({ ok: false, reason: 'cooldown', retryAt: Date.now() + 60_000 }))
    const t = setup(parts(true))
    const d = await dialog()
    await t.user.type(within(d).getByLabelText(/^password$/i), 'again')
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    await within(d).findByText('Too many wrong attempts.')
    expect(within(d).getByLabelText(/^password$/i)).toHaveAccessibleDescription(
      'Too many wrong attempts. Try again in 1:00.',
    )
    expect(within(d).getByRole('button', { name: 'Join' })).toBeDisabled()
  })

  it('a joined pad opens as the active tab', async () => {
    const store = initStore(createAppStore())
    const padNote = store.getState().newNote({ content: 'pad text' })
    const other = store.getState().newNote({ content: 'mine' })
    expect(store.getState().session.activeTabId).toBe(other)
    fakeHost(async (_p, _pw, _n, _s, onStatus) => {
      onStatus?.({ s: 'live', peers: 2 })
      return { ok: true, noteId: padNote }
    })
    const t = setup()
    const d = await dialog()
    await waitFor(() =>
      expect(within(d).getByRole('textbox', { name: /your name/i })).toHaveValue('Guest'),
    )
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(t.onJoined).toHaveBeenCalledWith(padNote))
    expect(store.getState().session.activeTabId).toBe(padNote)
  })

  it('Escape cancels', async () => {
    fakeHost(keepsTrying())
    const t = setup()
    await dialog()
    await t.user.keyboard('{Escape}')
    expect(t.onCancel).toHaveBeenCalled()
  })

  it('says when live pads can’t load here', async () => {
    // No pad host and no storage to make one from.
    const t = setup()
    const d = await dialog()
    expect(await within(d).findByRole('alert')).toHaveTextContent(/browser storage/i)
    expect(within(d).getByRole('button', { name: 'Join' })).toHaveAttribute('aria-disabled', 'true')
    await t.user.click(within(d).getByRole('button', { name: 'Cancel' }))
    expect(t.onCancel).toHaveBeenCalled()
  })
})

describe('JoinPadView: a pad this browser already knows', () => {
  it('a pad it is in reopens straight away, with no password asked', async () => {
    const store = initStore(createAppStore())
    const padNote = store.getState().newNote({ content: 'pad text' })
    store.getState().newNote({ content: 'mine' })
    const host = fakeHost(async () => ({ ok: true, noteId: padNote }), 'Ada', 'live')
    const t = setup(parts(true))
    await waitFor(() => expect(t.onJoined).toHaveBeenCalledWith(padNote))
    expect(host.join).toHaveBeenCalledWith(
      expect.objectContaining({ hasPassword: true }),
      null,
      'Ada',
      expect.any(AbortSignal),
    )
    expect(store.getState().session.activeTabId).toBe(padNote)
    expect(screen.queryByLabelText(/^password$/i)).toBeNull()
  })

  it('leaving the view while a pad it is in reopens stops that too', async () => {
    const host = fakeHost(keepsTrying({ s: 'connecting' }), 'Ada', 'live')
    const t = setup(parts(true))
    await waitFor(() => expect(host.join).toHaveBeenCalled())
    const signal = host.join.mock.calls[0][3]!
    expect(signal.aborted).toBe(false)
    t.view.unmount()
    expect(signal.aborted).toBe(true)
  })

  it('a pad it left asks again, the password too, as an ordinary join', async () => {
    const host = fakeHost(keepsTrying(), 'Guest', 'left')
    const t = setup(parts(true))
    const d = await dialog()
    await waitFor(() => expect(host.has).toHaveBeenCalled())
    const pw = within(d).getByLabelText(/^password$/i)
    await t.user.type(pw, 'again please')
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    expect(host.join).toHaveBeenCalledWith(
      expect.anything(),
      'again please',
      'Guest',
      expect.any(AbortSignal),
      expect.any(Function),
    )
  })

  it('a pad it knows was closed says so on open', async () => {
    const host = fakeHost(keepsTrying(), 'Guest', 'closed')
    setup()
    const d = await dialog()
    expect(await within(d).findByText('This pad was closed by its owner.')).toBeInTheDocument()
    expect(within(d).queryByRole('button', { name: 'Join' })).toBeNull()
    expect(host.join).not.toHaveBeenCalled()
  })

  it('a link already past its expiry says so on open, without trying', async () => {
    const host = fakeHost(keepsTrying())
    setup({ ...parts(true), exp: Math.floor(Date.now() / 1000) - 60 })
    const d = await dialog()
    expect(within(d).getByRole('status')).toHaveTextContent(/expired/i)
    expect(within(d).queryByRole('button', { name: 'Join' })).toBeNull()
    // The only way on has focus, not the name field of a join that can't happen.
    await waitFor(() =>
      expect(within(d).getByRole('button', { name: 'Go to my notes' })).toHaveFocus(),
    )
    expect(host.join).not.toHaveBeenCalled()
  })
})

describe('JoinPadView: status line', () => {
  it('is there from the start, so the first change is read out', async () => {
    fakeHost(keepsTrying())
    setup()
    const d = await dialog()
    expect(within(d).getByRole('status')).toHaveTextContent('')
  })

  it('an unexpected failure says to try again; the detail goes to the console', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeHost(async () => {
      throw new Error('IDBDatabase: internal detail')
    })
    const t = setup()
    const d = await dialog()
    await waitFor(() =>
      expect(within(d).getByRole('textbox', { name: /your name/i })).toHaveValue('Guest'),
    )
    await t.user.click(within(d).getByRole('button', { name: 'Join' }))
    await waitFor(() =>
      expect(within(d).getByRole('status')).toHaveTextContent('Couldn’t join. Try again.'),
    )
    expect(d).not.toHaveTextContent(/internal detail/)
    expect(logged).toHaveBeenCalled()
    logged.mockRestore()
  })
})

describe('BrokenPadLink', () => {
  it('says the link is incomplete', async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<BrokenPadLink onClose={onClose} />)
    const d = await screen.findByRole('dialog', { name: /this pad link is incomplete/i })
    expect(d).toHaveTextContent(/copy the whole link/i)
    await user.click(within(d).getByRole('button', { name: 'Go to my notes' }))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('showJoinPad', () => {
  it('shows the join view over the app and lets go of the link once done with', async () => {
    fakeHost(keepsTrying())
    sessionStorage.setItem('blankleaf:pad-entry', '#/p/waiting')
    const user = userEvent.setup()
    let remove = () => {}
    act(() => {
      remove = showJoinPad(parts())
    })
    const d = await dialog()
    await user.click(within(d).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sessionStorage.getItem('blankleaf:pad-entry')).toBeNull()
    remove()

    act(() => {
      remove = showJoinPad('invalid')
    })
    expect(await screen.findByRole('dialog', { name: /incomplete/i })).toBeInTheDocument()
    act(() => remove())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

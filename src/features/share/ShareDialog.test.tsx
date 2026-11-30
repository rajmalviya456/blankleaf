import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { COMMANDS } from '../../commands/registry'
import { createAppStore, initStore } from '../../store/store'
import type { CreatedShare, ShareHost } from './host'
import { ShareDialog } from './ShareDialog'
import { setShareHost, shareStore } from './shareStore'

function fakeHost(over: Partial<ShareHost> = {}) {
  const created: CreatedShare = {
    id: 's1',
    link: 'https://x.dev/blankleaf/#/s/KEY.exp.p',
    password: null,
    expiresAt: Date.now() + 300_000,
    message: 'MESSAGE',
  }
  // Like the real host: a share is active from when it's created until it's stopped.
  let rows: { id: string }[] = []
  const listeners = new Set<() => void>()
  const set = (next: { id: string }[]) => {
    rows = next
    listeners.forEach((cb) => cb())
  }
  const host = {
    create: vi.fn(async (_n, o) => {
      set([...rows, { id: created.id }])
      return {
        ...created,
        password: o.password,
        expiresAt: Date.now() + o.expiresInMs,
        message: o.password ? `MSG with Password: ${o.password}` : 'MSG without password',
      }
    }),
    stop: vi.fn(async (id: string) => set(rows.filter((r) => r.id !== id))),
    resume: vi.fn(),
    refresh: vi.fn(),
    stopServing: vi.fn(),
    active: () => rows,
    reconnecting: () => [],
    linkFor: () => '',
    messageFor: () => '',
    subscribe: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    dispose: vi.fn(),
    /** As when another window stops the share (or locks its note). */
    stoppedElsewhere: () => set([]),
    ...over,
  } as unknown as ShareHost & {
    create: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    stoppedElsewhere(): void
  }
  setShareHost(host)
  return host
}

function setup(content = 'hello world') {
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, content)
  // userEvent.setup() installs its own clipboard; replace it afterwards with a spy.
  const user = userEvent.setup()
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<ShareDialog />)
  act(() => shareStore.getState().open(id))
  return { id, store, writeText, user }
}

afterEach(() => {
  act(() => shareStore.getState().close())
  vi.useRealTimers()
})

describe('ShareDialog', () => {
  it('opens from the Share note command for the active note', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    COMMANDS.find((c) => c.id === 'note.share')!.run({ store })
    expect(shareStore.getState().dialogNoteId).toBe(id)
  })

  it('password on by default with a generated value; ↻ changes it', async () => {
    fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    expect(within(dialog).getByRole('switch', { name: /protect with password/i })).toBeChecked()
    const field = within(dialog).getByRole('textbox', { name: /^password$/i }) as HTMLInputElement
    expect(field.value).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/)
    const before = field.value
    await user.click(within(dialog).getByRole('button', { name: /new password/i }))
    expect(field.value).not.toBe(before)
  })

  it('the password switch and the chosen expiry show an edge (3:1), not only a faint tint', async () => {
    fakeHost()
    setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    expect(within(dialog).getByRole('switch', { name: /protect with password/i })).toHaveClass(
      'border',
      'border-border-field',
    )
    const expiry = within(dialog).getByRole('radiogroup', { name: 'Link expires after' })
    for (const option of within(expiry).getAllByRole('radio')) {
      if (option.getAttribute('aria-checked') === 'true')
        expect(option).toHaveClass('ring-1', 'ring-border-field')
      else expect(option).not.toHaveClass('ring-border-field')
    }
  })

  it('custom password shorter than 8 disables Create', async () => {
    fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    const field = within(dialog).getByRole('textbox', { name: /^password$/i })
    await user.clear(field)
    await user.type(field, 'short')
    expect(within(dialog).getByRole('button', { name: /create link/i })).toBeDisabled()
  })

  it('turning the password off hides it and the message has no Password line', async () => {
    const host = fakeHost()
    const { user, writeText } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    expect(within(dialog).queryByRole('textbox', { name: /^password$/i })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    expect(host.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ expiresInMs: 300_000, password: null }),
    )
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('MSG without password'))
  })

  it('create copies the message and shows link, password and countdown', async () => {
    const host = fakeHost()
    const { user, writeText } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('radio', { name: '1 hour' }))
    const pw = (within(dialog).getByRole('textbox', { name: /^password$/i }) as HTMLInputElement)
      .value
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    expect(host.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ expiresInMs: 3_600_000, password: pw }),
    )
    expect(await within(dialog).findByText(/message copied/i)).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(`MSG with Password: ${pw}`)
    expect(
      within(dialog).getByDisplayValue('https://x.dev/blankleaf/#/s/KEY.exp.p'),
    ).toBeInTheDocument()
    expect(within(dialog).getByDisplayValue(pw)).toBeInTheDocument()
    expect(within(dialog).getByText(/expires in/i)).toHaveTextContent(/1:00:00|59:59/)
    expect(within(dialog).getByText(/keep blankleaf open/i)).toBeInTheDocument()
  })

  it('countdown ticks every second and the bar shrinks', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    await within(dialog).findByText(/message copied/i)
    const label = () => within(dialog).getByText(/expires in/i).textContent
    const bar = () => (within(dialog).getByRole('progressbar') as HTMLElement).style.width
    const firstLabel = label()
    const firstBar = parseFloat(bar())
    act(() => void vi.advanceTimersByTime(1000))
    expect(label()).not.toBe(firstLabel)
    expect(parseFloat(bar())).toBeLessThan(firstBar)
    act(() => void vi.advanceTimersByTime(296_000))
    expect(label()).toMatch(/^Expires in 0:0\d$/)
    expect(parseFloat(bar())).toBeLessThan(2)
  })

  it('says the link has expired once it ends, and offers a new one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const host = fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    await within(dialog).findByText(/message copied/i)
    act(() => void vi.advanceTimersByTime(301_000))
    expect(within(dialog).getByRole('status')).toHaveTextContent(/expired/i)
    expect(within(dialog).queryByRole('button', { name: /stop sharing/i })).toBeNull()
    expect(within(dialog).queryByText(/expires in/i)).toBeNull()
    expect(within(dialog).queryByText(/keep blankleaf open/i)).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /copy link/i })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'New link' }))
    const create = within(dialog).getByRole('button', { name: /create link/i })
    expect(create).toHaveFocus()
    await user.click(create)
    expect(host.create).toHaveBeenCalledTimes(2)
  })

  it('a link the host drops at expiry, just before the countdown’s tick, says expired', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const host = fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    await within(dialog).findByText(/message copied/i)
    act(() => void vi.advanceTimersByTime(299_000))
    act(() => host.stoppedElsewhere())
    expect(within(dialog).getByRole('status')).toHaveTextContent(/expired/i)
  })

  it('says sharing stopped when another window stops it; a locked note isn’t offered again', async () => {
    const host = fakeHost()
    const { user, store, id } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    await within(dialog).findByText(/message copied/i)
    act(() => host.stoppedElsewhere())
    expect(within(dialog).getByRole('status')).toHaveTextContent(/stopped/i)
    expect(within(dialog).queryByRole('button', { name: /stop sharing/i })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'New link' })).toBeInTheDocument()
    act(() =>
      store
        .getState()
        .applyLock(
          id,
          { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id },
          'Locked note',
        ),
    )
    expect(within(dialog).queryByRole('button', { name: 'New link' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Done' })).toBeInTheDocument()
  })

  it('closes when the note is deleted meanwhile, instead of going blank', async () => {
    fakeHost()
    const { store, id } = setup()
    await screen.findByRole('dialog', { name: /share/i })
    act(() => {
      store.getState().trashNote(id)
      store.getState().purgeNote(id)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Create link keeps focus while it works, and a second press does nothing', async () => {
    let fail!: (e: Error) => void
    const host = fakeHost({
      create: vi.fn(() => new Promise<never>((_, reject) => (fail = reject))),
    })
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    const create = within(dialog).getByRole('button', { name: /create link/i })
    await user.click(create)
    expect(create).toHaveAttribute('aria-disabled', 'true')
    await user.click(create)
    expect(host.create).toHaveBeenCalledOnce()
    // Long enough for the page to redraw, when a button that has focus may lose it.
    await new Promise((r) => setTimeout(r, 50))
    await act(async () => fail(new Error('No connection.')))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('No connection.')
    expect(create).toHaveFocus()
  })

  it('says what each copy did in a status message, keeping focus on the button', async () => {
    fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    const status = await within(dialog).findByRole('status')
    await vi.waitFor(() => expect(status).toHaveTextContent('Message copied'))
    const copyLink = within(dialog).getByRole('button', { name: /copy link/i })
    await user.click(copyLink)
    expect(status).toHaveTextContent('Link copied')
    expect(copyLink).toHaveFocus()
    const copyPassword = within(dialog).getByRole('button', { name: /copy password/i })
    await user.click(copyPassword)
    expect(status).toHaveTextContent('Password copied')
    expect(copyPassword).toHaveFocus()
  })

  it('says so on screen when a copy fails', async () => {
    fakeHost()
    const { user, writeText } = setup()
    writeText.mockRejectedValue(new Error('denied'))
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    const status = await within(dialog).findByRole('status')
    await vi.waitFor(() => expect(status).toHaveTextContent(/couldn’t copy/i))
    const copyLink = within(dialog).getByRole('button', { name: /copy link/i })
    await user.click(copyLink)
    expect(status).toHaveTextContent(/couldn’t copy — select the link/i)
    expect(copyLink).toHaveFocus()
  })

  it('the expiry choices are one Tab stop, and the arrow keys move and choose', async () => {
    fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    const option = (name: string) => within(dialog).getByRole('radio', { name })
    const others = (name: string) =>
      ['5 min', '1 hour', '1 day', '7 days'].filter((n) => n !== name).map(option)
    expect(option('5 min')).toHaveAttribute('tabindex', '0')
    for (const o of others('5 min')) expect(o).toHaveAttribute('tabindex', '-1')
    act(() => option('5 min').focus())
    await user.keyboard('{ArrowRight}')
    expect(option('1 hour')).toBeChecked()
    expect(option('1 hour')).toHaveFocus()
    for (const o of others('1 hour')) expect(o).toHaveAttribute('tabindex', '-1')
    await user.keyboard('{End}')
    expect(option('7 days')).toBeChecked()
    await user.keyboard('{ArrowRight}')
    expect(option('5 min')).toBeChecked()
    expect(option('5 min')).toHaveFocus()
  })

  it('a too-short password is marked on its field with the reason, once something is typed', async () => {
    fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    const field = within(dialog).getByRole('textbox', { name: /^password$/i })
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    await user.clear(field)
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).queryByText('Use at least 8 characters.')).toBeNull()
    await user.type(field, 'short')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription('Use at least 8 characters.')
    await user.type(field, '-but-longer')
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    expect(field).not.toHaveAccessibleDescription()
  })

  it('closing while the link is being made cancels it, and copies nothing', async () => {
    let finish!: (s: CreatedShare) => void
    let signal: AbortSignal | undefined
    fakeHost({
      create: vi.fn((_n, o) => {
        signal = o.signal
        return new Promise<CreatedShare>((r) => (finish = r))
      }),
    } as Partial<ShareHost>)
    const { user, writeText } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    expect(within(dialog).getByRole('button', { name: /creating link/i })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () =>
      finish({
        id: 's1',
        link: 'https://x.dev/blankleaf/#/s/KEY.exp.n',
        password: null,
        expiresAt: Date.now() + 300_000,
        message: 'MESSAGE',
      }),
    )
    expect(writeText).not.toHaveBeenCalled()
    expect(signal?.aborted).toBe(true)
  })

  it('stop calls host.stop and closes', async () => {
    const host = fakeHost()
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    await within(dialog).findByText(/message copied/i)
    await user.click(within(dialog).getByRole('button', { name: /stop sharing/i }))
    expect(host.stop).toHaveBeenCalledWith('s1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows an error when sharing is unavailable', async () => {
    fakeHost({
      create: vi.fn(async () => {
        throw Object.assign(new Error('Couldn’t reach the sharing service.'), {
          kind: 'unavailable',
        })
      }),
    } as Partial<ShareHost>)
    const { user } = setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    await user.click(within(dialog).getByRole('button', { name: /create link/i }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /couldn’t reach the sharing service/i,
    )
  })

  it('shows the size against the 5 MB limit', async () => {
    fakeHost()
    setup('x'.repeat(5000))
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    expect(await within(dialog).findByText(/of 5 MB/)).toBeInTheDocument()
  })

  it('explains when sharing needs browser storage', async () => {
    setShareHost(null)
    setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    expect(within(dialog).getByText(/needs browser storage/i)).toBeInTheDocument()
    fireEvent.keyDown(dialog, { key: 'Escape' })
  })

  it('says plainly that expiry can’t take back a copy already opened', async () => {
    fakeHost()
    setup()
    const dialog = await screen.findByRole('dialog', { name: /share/i })
    expect(within(dialog).getByText(/can keep a copy/i)).toBeInTheDocument()
  })
})

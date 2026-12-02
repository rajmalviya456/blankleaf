import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ChannelHub, fakeLocks } from '../../../tests/tabs'
import { COMMANDS } from '../../commands/registry'
import { openDb, type PadRow } from '../../db/db'
import type { NotePad } from '../../domain/types'
import { startPersistence } from '../../store/persistence'
import { createAppStore, initStore } from '../../store/store'
import { __setPbkdf2Iterations, PBKDF2_ITERATIONS } from '../share/crypto'
import { createMemoryTransport } from '../share/memoryTransport'
import { parsePadHash } from './link'
import { createPadHost, type CreatedPad, type PadHost } from './padHost'
import { padStore, setPadHost } from './padStore'
import type { Wire } from './protocol'
import { StartPadDialog } from './StartPadDialog'

beforeAll(() => __setPbkdf2Iterations(1000))
afterAll(() => __setPbkdf2Iterations(PBKDF2_ITERATIONS))

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  act(() => padStore.setState({ dialog: null, busy: false }))
  for (const f of cleanups.splice(0).reverse()) await f()
  setPadHost(null)
})

type Store = ReturnType<typeof createAppStore>

/** A stand-in host that changes the note as the real one does. */
function fakeHost(store: Store, over: Partial<PadHost> = {}) {
  const setPad = (noteId: string, pad: NotePad) =>
    store.setState({
      notes: { ...store.getState().notes, [noteId]: { ...store.getState().notes[noteId], pad } },
    })
  const host = {
    start: vi.fn(async (noteId: string, o: { password: string | null }) => {
      setPad(noteId, { id: 'p1', role: 'owner', state: 'live' })
      return {
        padId: 'p1',
        link: 'https://x.dev/blankleaf/#/p/LINK',
        message: o.password ? `MSG Password: ${o.password}` : 'MSG',
      }
    }),
    stop: vi.fn(async () => {
      const id = Object.values(store.getState().notes).find((n) => n.pad?.id === 'p1')!.id
      setPad(id, { id: 'p1', role: 'owner', state: 'closed', endedAt: Date.now() })
    }),
    leave: vi.fn(async () => {}),
    getName: () => 'Ada',
    setName: vi.fn(),
    active: () => [] as PadRow[],
    linkFor: () => '',
    messageFor: () => '',
    subscribe: () => () => {},
    ...over,
  } as unknown as PadHost & {
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
  }
  setPadHost(host)
  return host
}

function fakeWindow(): Window {
  const t = new EventTarget() as unknown as Window
  ;(t as unknown as { document: Document }).document = document
  return t
}

/** A real pad host on an in-memory network, saving to its own (fake) IndexedDB. */
function realHost(store: Store): PadHost {
  const db = openDb(`start-pad-${Math.random()}`)
  const target = fakeWindow()
  const persistence = startPersistence(store, db, { contentDelay: 20, sessionDelay: 20, target })
  const host = createPadHost({
    db,
    store,
    persistence,
    transport: createMemoryTransport<Wire>(),
    appUrl: 'https://x.dev/blankleaf/',
    locks: fakeLocks(),
    channel: new ChannelHub().open,
    target,
  })
  cleanups.push(async () => {
    await persistence.flush()
    host.dispose()
    persistence.stop()
    await db.delete()
  })
  setPadHost(host)
  return host
}

function setup(mode: 'start' | 'stop' | 'leave' = 'start', pad?: NotePad) {
  const store = initStore(createAppStore())
  const id = store
    .getState()
    .newNote({ content: 'hello pad', title: 'Interview', ...(pad && { pad }) })
  // userEvent.setup() installs its own clipboard; replace it afterwards with a spy.
  const user = userEvent.setup()
  const writeText = vi.fn(async (_text: string) => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(<StartPadDialog />)
  return { store, id, user, writeText, open: () => act(() => padStore.getState().open(id, mode)) }
}

const startDialog = () => screen.findByRole('dialog', { name: /start live pad/i })

describe('StartPadDialog', () => {
  it('opens from the Start live pad command for the active note', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    COMMANDS.find((c) => c.id === 'pad.start')!.run({ store })
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'start' })
  })

  it('starts with password off, expiry Never, and the remembered name', async () => {
    const t = setup()
    fakeHost(t.store)
    t.open()
    const dialog = await startDialog()
    expect(within(dialog).getByRole('switch', { name: /protect with password/i })).not.toBeChecked()
    expect(within(dialog).queryByRole('textbox', { name: /^password$/i })).toBeNull()
    expect(within(dialog).getByRole('radio', { name: 'Never' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(within(dialog).getByRole('textbox', { name: /your name/i })).toHaveValue('Ada')
  })

  it('turning the password on fills a generated one; under 8 characters disables Start', async () => {
    const t = setup()
    fakeHost(t.store)
    t.open()
    const dialog = await startDialog()
    await t.user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    const field = within(dialog).getByRole('textbox', { name: /^password$/i }) as HTMLInputElement
    expect(field.value).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/)
    const start = within(dialog).getByRole('button', { name: /^start live pad$/i })
    expect(start).toBeEnabled()
    await t.user.clear(field)
    await t.user.type(field, 'short')
    expect(start).toBeDisabled()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByText(/at least 8 characters/i)).toBeInTheDocument()
    await t.user.type(field, 'er!!')
    expect(start).toBeEnabled()
    // Emptied, it says so too: Start waits for a password while the switch is on.
    await t.user.clear(field)
    expect(start).toBeDisabled()
    expect(within(dialog).getByText(/at least 8 characters/i)).toBeInTheDocument()
  })

  it('says it’s loading while the live pad code downloads', async () => {
    const t = setup()
    // No host yet (and, here, no storage to make one with).
    t.open()
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(/browser storage/i)
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  it('can’t be closed while the pad starts, so its password is never lost', async () => {
    const t = setup()
    let finish = () => {}
    const host = fakeHost(t.store, {
      start: vi.fn(
        (_id: string, o: { password: string | null }) =>
          new Promise<CreatedPad>((resolve) => {
            finish = () =>
              resolve({
                padId: 'p1',
                link: 'https://x.dev/blankleaf/#/p/LINK',
                message: `MSG Password: ${o.password}`,
              })
          }),
      ),
    })
    t.open()
    const dialog = await startDialog()
    await t.user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    const pw = (within(dialog).getByRole('textbox', { name: /^password$/i }) as HTMLInputElement)
      .value
    await t.user.click(within(dialog).getByRole('button', { name: /^start live pad$/i }))
    expect(host.start).toHaveBeenCalled()
    expect(within(dialog).getByRole('button', { name: /starting/i })).toBeInTheDocument()

    await t.user.keyboard('{Escape}')
    // A tap outside, on the overlay.
    await t.user.click(document.querySelector('.np-overlay')!)
    const x = within(dialog).getByRole('button', { name: /^close/i })
    expect(x).toHaveAttribute('aria-disabled', 'true')
    expect(x).toHaveAccessibleName(/available when done/i)
    await t.user.click(x)
    act(() => padStore.getState().close())
    expect(padStore.getState().dialog).not.toBeNull()
    expect(dialog).toBeInTheDocument()

    await act(async () => finish())
    expect(await within(dialog).findByRole('textbox', { name: /^password$/i })).toHaveValue(pw)
    expect(t.writeText).toHaveBeenCalledWith(`MSG Password: ${pw}`)
    // Done now, it closes as usual.
    await t.user.keyboard('{Escape}')
    expect(padStore.getState().dialog).toBeNull()
  })

  it.each([
    ['Never', null],
    ['1 hour', 3_600_000],
    ['2 hours', 7_200_000],
    ['1 day', 86_400_000],
    ['1 week', 604_800_000],
  ])('offers expiry %s', async (label, ms) => {
    const t = setup()
    const host = fakeHost(t.store)
    t.open()
    const dialog = await startDialog()
    await t.user.click(within(dialog).getByRole('radio', { name: label }))
    expect(within(dialog).getByRole('radio', { name: label })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await t.user.click(within(dialog).getByRole('button', { name: /^start live pad$/i }))
    expect(host.start).toHaveBeenCalledWith(t.id, {
      password: null,
      expiresInMs: ms,
      name: 'Ada',
    })
  })

  it('Start copies the link and message, and the note gets a live badge', async () => {
    const t = setup()
    realHost(t.store)
    t.open()
    const dialog = await startDialog()
    const name = within(dialog).getByRole('textbox', { name: /your name/i })
    await t.user.clear(name)
    await t.user.type(name, 'Raj')
    await t.user.click(within(dialog).getByRole('switch', { name: /protect with password/i }))
    const pw = (within(dialog).getByRole('textbox', { name: /^password$/i }) as HTMLInputElement)
      .value
    await t.user.click(within(dialog).getByRole('button', { name: /^start live pad$/i }))

    expect(await within(dialog).findByText(/message copied/i, {}, { timeout: 8000 })).toBeVisible()
    const link = (within(dialog).getByRole('textbox', { name: 'Link' }) as HTMLInputElement).value
    expect(parsePadHash(new URL(link).hash)).toMatchObject({ hasPassword: true, exp: 0 })
    const message = t.writeText.mock.calls[0][0] as string
    expect(message).toContain(link)
    // Shown and copied now only: the password is never stored, so it can't be copied later.
    expect(message).toContain(`Password: ${pw}`)
    expect(within(dialog).getByRole('textbox', { name: /^password$/i })).toHaveValue(pw)
    await t.user.click(within(dialog).getByRole('button', { name: /copy password/i }))
    expect(t.writeText).toHaveBeenLastCalledWith(pw)

    // The note is now the owner's live pad (its badge in the note list reads this).
    expect(t.store.getState().notes[t.id].pad).toEqual({
      id: expect.any(String),
      role: 'owner',
      state: 'live',
    })
  }, 15_000)

  it('keeps a line for what was copied, so Done doesn’t move when it’s said', async () => {
    const t = setup()
    fakeHost(t.store)
    t.open()
    const dialog = await startDialog()
    await t.user.click(within(dialog).getByRole('button', { name: /^start live pad$/i }))
    const done = await within(dialog).findByRole('button', { name: 'Done' })
    const said = within(dialog).getByRole('status')
    // Said a moment after the view appears: the line is there, one line high, before that.
    expect(said).toBeEmptyDOMElement()
    expect(said).toHaveClass('min-h-[1lh]')
    expect(await within(dialog).findByText(/message copied/i)).toBeVisible()
    expect(done).toBeInTheDocument()
  })

  it('a link copied straight away stays said: the first copy’s message doesn’t replace it', async () => {
    const t = setup()
    fakeHost(t.store)
    t.open()
    const dialog = await startDialog()
    await t.user.click(within(dialog).getByRole('button', { name: /^start live pad$/i }))
    // Within the moment before the first copy is said.
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Copy link' }))
    const said = within(dialog).getByRole('status')
    await vi.waitFor(() => expect(said).toHaveTextContent('Link copied'))
    await new Promise((r) => setTimeout(r, 200))
    expect(said).toHaveTextContent('Link copied')
  })

  it('says why a pad couldn’t start', async () => {
    const t = setup()
    fakeHost(t.store, {
      start: vi.fn(async () => {
        throw new Error('A locked note can’t become a live pad.')
      }),
    })
    t.open()
    const dialog = await startDialog()
    await t.user.click(within(dialog).getByRole('button', { name: /^start live pad$/i }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/locked note/i)
  })

  it('Stop explains that people keep the copy they have, a modified browser could ignore it, and what to do about someone unwanted', async () => {
    const t = setup('stop', { id: 'p1', role: 'owner', state: 'live' })
    const host = fakeHost(t.store)
    t.open()
    const dialog = await screen.findByRole('dialog', { name: /stop live pad/i })
    expect(screen.getByText(/keep the copy they already have/i)).toBeInTheDocument()
    expect(within(dialog).getByText(/modified browser could ignore/i)).toBeInTheDocument()
    // The one remedy for someone blocking the pad, or who shouldn't be in it (spec §7.3).
    expect(dialog).toHaveTextContent(
      'If someone is blocking the pad or shouldn’t be in it, stop it and start a new pad: it gets a new link to send only to the people you want.',
    )
    // The safe choice has focus: Enter doesn't end the pad by accident.
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await t.user.click(within(dialog).getByRole('button', { name: /^stop live pad$/i }))
    expect(host.stop).toHaveBeenCalledWith('p1')
    await vi.waitFor(() => expect(padStore.getState().dialog).toBeNull())
    expect(t.store.getState().notes[t.id].pad?.state).toBe('closed')
  })

  it('dialog: labelled, focus starts on the first field, Escape closes, focus returns', async () => {
    const t = setup()
    fakeHost(t.store)
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    t.open()
    const dialog = await startDialog()
    expect(dialog).toHaveAccessibleName(/start live pad.*interview/i)
    expect(within(dialog).getByRole('textbox', { name: /your name/i })).toHaveFocus()
    // Every control is named.
    for (const el of within(dialog).getAllByRole('button')) expect(el).toHaveAccessibleName()
    expect(within(dialog).getByRole('radiogroup')).toHaveAccessibleName()
    await t.user.keyboard('{Escape}')
    expect(padStore.getState().dialog).toBeNull()
    await vi.waitFor(() => expect(opener).toHaveFocus())
    opener.remove()
  })

  it('closes when its note is deleted for good meanwhile', async () => {
    const t = setup()
    fakeHost(t.store)
    t.open()
    await startDialog()
    act(() => {
      t.store.getState().trashNote(t.id)
      t.store.getState().purgeNote(t.id)
    })
    await vi.waitFor(() => expect(padStore.getState().dialog).toBeNull())
  })
})

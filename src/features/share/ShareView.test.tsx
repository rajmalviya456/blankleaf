import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DB_NAME } from '../../db/db'
import { DEFAULT_SETTINGS, editorFontStack, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { deriveSecrets } from './crypto'
import { COOL_DOWN_START_MS, createShareHost, type ShareHost } from './host'
import { parseShareHash } from './link'
import { createMemoryTransport } from './memoryTransport'
import { createReceiver } from './receiver'
import { BrokenShareLink, ShareView } from './ShareView'
import { TransportError, type ShareTransport } from './transport'
import { withTestDb } from '../../../tests/db'
import { fastPbkdf2 } from '../../../tests/crypto'

fastPbkdf2()

const db = withTestDb('view')
const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((f) => f())
  vi.useRealTimers()
})

const note = (patch: Partial<Note> = {}): Note => ({
  ...newNoteDraft(1, DEFAULT_SETTINGS),
  title: 'api-fix.js',
  content: 'const retry = 3',
  language: 'javascript',
  ...patch,
})

function host(t: ShareTransport): ShareHost {
  const h = createShareHost({
    db: db(),
    transport: t,
    appUrl: 'https://x.dev/blankleaf/',
    channel: null,
  })
  cleanups.push(() => h.dispose())
  return h
}

function view(t: ShareTransport, link: string) {
  const onSave = vi.fn()
  const onClose = vi.fn()
  const onDownload = vi.fn()
  const parts = parseShareHash(new URL(link).hash)!
  const utils = render(
    <ShareView
      parts={parts}
      transport={t}
      onSave={onSave}
      onClose={onClose}
      onDownload={onDownload}
    />,
  )
  cleanups.push(() => utils.unmount())
  return { onSave, onClose, onDownload, user: userEvent.setup() }
}

describe('ShareView', () => {
  it('opening a share link creates no notes', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    view(t, created.link)
    expect(await screen.findByRole('textbox', { name: /shared note/i })).toBeInTheDocument()
    const names = (await indexedDB.databases()).map((d) => d.name)
    expect(names).not.toContain(DB_NAME)
  })

  it('password flow to a read-only note', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), {
      expiresInMs: 300_000,
      password: 'kq7m-x3vr-p9tz',
    })
    const { user } = view(t, created.link)
    expect(screen.queryByText(/password isn’t right/i)).toBeNull()
    await user.type(screen.getByLabelText(/^password$/i), 'nope-nope-nope{Enter}')
    expect(await screen.findByText('That password isn’t right. Try again.')).toBeInTheDocument()
    const field = screen.getByLabelText(/^password$/i)
    await user.clear(field)
    await user.type(field, 'kq7mx3vrp9tz{Enter}')
    const editor = await screen.findByRole('textbox', { name: /shared note/i })
    expect(editor).toHaveTextContent('const retry = 3')
    expect(editor).toHaveAttribute('contenteditable', 'false')
    expect(document.querySelector('[data-banner]')).toHaveTextContent(/expires in \d+:\d\d/)
  })

  it('save hands over a copy titled "<title> (shared)" in the same format', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    const { onSave, user } = view(t, created.link)
    await user.click(await screen.findByRole('button', { name: /save to my notes/i }))
    expect(onSave).toHaveBeenCalledWith({
      title: 'api-fix.js (shared)',
      content: 'const retry = 3',
      language: 'javascript',
      mode: 'plain',
    })
  })

  it('untitled notes are saved under their first line', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note({ title: null, content: 'Grocery list\nmilk' }), {
      expiresInMs: 300_000,
      password: null,
    })
    const { onSave, user } = view(t, created.link)
    await user.click(await screen.findByRole('button', { name: /save to my notes/i }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ title: 'Grocery list (shared)' }))
  })

  it('download exports with the format extension', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    const { onDownload, user } = view(t, created.link)
    await user.click(await screen.findByRole('button', { name: /download/i }))
    expect(onDownload).toHaveBeenCalledWith(expect.objectContaining({ name: 'api-fix.js.js' }))
  })

  describe('copy', () => {
    async function copyWith(writeText: () => Promise<void>) {
      const t = createMemoryTransport()
      const created = await host(t).create(note({ content: 'line one\nline two' }), {
        expiresInMs: 300_000,
        password: null,
      })
      const { user } = view(t, created.link)
      const button = await screen.findByRole('button', { name: 'Copy' })
      // userEvent.setup() installs its own clipboard; replace it with a spy afterwards.
      const spy = vi.fn(writeText)
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: spy },
        configurable: true,
      })
      await user.click(button)
      return spy
    }

    it('puts the whole note on the clipboard, without downloading', async () => {
      const writeText = await copyWith(async () => {})
      expect(writeText).toHaveBeenCalledWith('line one\nline two')
      expect(await screen.findByText('Copied the note')).toHaveAttribute('aria-live', 'polite')
      expect(screen.getByRole('button', { name: 'Copied' })).toBeVisible()
    })

    it('says so when the browser blocks the clipboard', async () => {
      await copyWith(async () => {
        throw new Error('denied')
      })
      expect(
        await screen.findByText('Couldn’t copy — select the text and copy it yourself'),
      ).toBeVisible()
      expect(screen.getByRole('button', { name: 'Copy' })).toBeVisible()
    })
  })

  it('expired link shows the expired screen', () => {
    const link = `https://x.dev/blankleaf/#/s/${'A'.repeat(43)}.1.n`
    view(createMemoryTransport(), link)
    expect(
      screen.getByRole('heading', { name: /this shared note has expired/i }),
    ).toBeInTheDocument()
  })

  it('stopped share says the sender stopped sharing', async () => {
    const t = createMemoryTransport()
    const h = host(t)
    const created = await h.create(note(), { expiresInMs: 300_000, password: null })
    await h.stop(created.id)
    view(t, created.link)
    expect(await screen.findByRole('heading', { name: /stopped sharing/i })).toBeInTheDocument()
  })

  it('a note too large to open says so, with a way back to the notes and no password asked', async () => {
    const t = createMemoryTransport()
    const link = `https://x.dev/blankleaf/#/s/${'A'.repeat(43)}.${Math.ceil(Date.now() / 1000 + 300).toString(36)}.n`
    const parts = parseShareHash(new URL(link).hash)!
    const { peerId } = await deriveSecrets(parts.key, parts.exp, null)
    const sender = await t.host(peerId, (c) =>
      c.onMessage(() => {
        c.send({ type: 'parts', iv: 'AAAAAAAAAAAAAAAA', count: 2 })
        c.send({ type: 'part', i: 0, data: 'A'.repeat(9e6) })
      }),
    )
    cleanups.push(() => sender.stop())
    view(t, link)
    expect(
      await screen.findByRole('heading', { name: 'This note is too large to open' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go to my notes' })).toBeInTheDocument()
    expect(screen.queryByLabelText(/^password$/i)).toBeNull()
  })

  it('stays readable after the countdown hits zero', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 60_000, password: null })
    view(t, created.link)
    await screen.findByRole('textbox', { name: /shared note/i })
    const banner = document.querySelector('[data-banner]') as HTMLElement
    const before = banner.textContent
    act(() => void vi.advanceTimersByTime(1000))
    expect(banner.textContent).not.toBe(before)
    act(() => void vi.advanceTimersByTime(70_000))
    expect(banner).toHaveTextContent(/link has expired · you can still save your copy/i)
    expect(screen.getByRole('textbox', { name: /shared note/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save to my notes/i })).toBeEnabled()
  })

  it('a long title is cut short on its own: the time left, or that it’s over, always shows', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const long = 'Minutes of the planning meeting about the spring garden party, with every vote'
    const t = createMemoryTransport()
    const created = await host(t).create(note({ title: long }), {
      expiresInMs: 60_000,
      password: null,
    })
    view(t, created.link)
    await screen.findByRole('textbox', { name: /shared note/i })
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading).toHaveClass('truncate')
    // Shortened, the whole title is there on hover.
    expect(within(heading).getByText(long)).toHaveAttribute('title', long)
    const left = screen.getByText(/expires in \d+:\d\d/)
    expect(left.closest('.truncate')).toBeNull()
    act(() => void vi.advanceTimersByTime(70_000))
    const over = screen.getByText(/this link has expired · you can still save your copy/i)
    expect(over.closest('.truncate')).toBeNull()
  })

  it('the waiting screen lets the recipient go to their notes', async () => {
    const t = createMemoryTransport()
    const h = host(t)
    const created = await h.create(note(), { expiresInMs: 300_000, password: null })
    h.dispose()
    const { onClose, user } = view(t, created.link)
    // Connecting has the same way out; wait for the waiting card itself.
    await screen.findByRole('heading', { name: /waiting for the sender/i }, { timeout: 4000 })
    await user.click(screen.getByRole('button', { name: /go to my notes/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('Markdown too deep for the preview leaves the text on screen and Save working', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => quiet.mockRestore())
    // A sender can share anything: thousands of nested quotes overflow the Markdown pipeline.
    const content = '>'.repeat(2500) + ' x'
    const t = createMemoryTransport()
    const created = await host(t).create(note({ title: 'quotes', content, mode: 'markdown' }), {
      expiresInMs: 300_000,
      password: null,
    })
    const { onSave, user } = view(t, created.link)
    // Shown as plain text instead (by whichever boundary catches it first).
    expect(await screen.findByText(content)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /save to my notes/i }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ content, mode: 'markdown' }))
  })

  it('fits a phone: the banner gets its own line and every action is a 44px target', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    view(t, created.link)
    await screen.findByRole('button', { name: /save to my notes/i })
    const banner = document.querySelector('[data-banner]') as HTMLElement
    expect(banner.className).toContain('max-sm:basis-full')
    for (const name of [/download/i, /save to my notes/i, /close/i])
      expect(screen.getByRole('button', { name }).className).toContain('max-sm:h-11')
  })

  it('on a phone the lock stays beside the banner’s words, not on a line of its own', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    view(t, created.link)
    await screen.findByRole('button', { name: /save to my notes/i })
    const banner = document.querySelector('[data-banner]') as HTMLElement
    // The banner takes a whole line there: anything before it in the header would be left on a
    // line by itself, so the lock goes inside it.
    expect(banner.querySelector('svg.lucide-lock')).not.toBeNull()
    expect(banner.parentElement?.firstElementChild).toBe(banner)
  })

  it('the password field has an outline that stands out (3:1), not the faint divider colour', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), {
      expiresInMs: 300_000,
      password: 'kq7m-x3vr-p9tz',
    })
    view(t, created.link)
    const field = screen.getByLabelText(/^password$/i)
    expect(field).toHaveClass('border-border-field')
    expect(field).not.toHaveClass('border-border')
  })

  it('prints the whole text, not just the lines the source view has drawn', async () => {
    const content = Array.from({ length: 400 }, (_, i) => `const step${i} = ${i}`).join('\n')
    const t = createMemoryTransport()
    const created = await host(t).create(note({ content }), {
      expiresInMs: 300_000,
      password: null,
    })
    view(t, created.link)
    const editor = await screen.findByRole('textbox', { name: /shared note/i })
    // On paper only (the print styles): the editor gives way to the text, and the page grows.
    const paper = [...document.querySelectorAll('pre')].find((p) => p.textContent === content)
    expect(paper).toHaveClass('hidden', 'print:block')
    expect(editor.closest('.cm-theme')).toHaveClass('print:hidden')
    expect(screen.getByRole('main', { name: 'Shared note' })).toHaveClass('print:overflow-visible')
  })
})

describe('screen readers and keyboards', () => {
  const soon = () => (Math.ceil(Date.now() / 1000) + 300).toString(36)

  it('a wrong password describes the password field and is announced', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), {
      expiresInMs: 300_000,
      password: 'kq7m-x3vr-p9tz',
    })
    const { user } = view(t, created.link)
    await user.type(screen.getByLabelText(/^password$/i), 'nope-nope-nope{Enter}')
    await screen.findByText('That password isn’t right. Try again.')
    const field = screen.getByLabelText(/^password$/i)
    expect(field).toHaveAccessibleDescription('That password isn’t right. Try again.')
    expect(screen.getByRole('alert')).toHaveTextContent('That password isn’t right. Try again.')
    // The field is where the next try is typed: focus stays there, not on the heading.
    expect(field).toHaveFocus()
  })

  it('too many wrong attempts describe the password field', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), {
      expiresInMs: 300_000,
      password: 'kq7m-x3vr-p9tz',
    })
    const { user } = view(t, created.link)
    for (let i = 0; i < 6; i++) {
      await user.type(await screen.findByLabelText(/^password$/i), `wrong-${i}-wrong{Enter}`)
      await screen.findByText(
        i < 5 ? 'That password isn’t right. Try again.' : /too many wrong attempts/i,
      )
    }
    expect(screen.getByLabelText(/^password$/i)).toHaveAccessibleDescription(
      /too many wrong attempts/i,
    )
  })

  it('says what the page is doing in a status message: waiting for the sender', async () => {
    const t = createMemoryTransport()
    const h = host(t)
    const created = await h.create(note(), { expiresInMs: 300_000, password: null })
    h.dispose()
    view(t, created.link)
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/waiting for the sender/i),
    )
  })

  it('when the note arrives, focus moves to its heading', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    view(t, created.link)
    await screen.findByRole('textbox', { name: /shared note/i })
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading).toHaveTextContent('api-fix.js')
    expect(document.activeElement).not.toBe(document.body)
    expect(heading).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent(/shared note opened/i)
  })

  it('a card that replaces the one in use takes focus to its heading', async () => {
    // Each connection attempt fails only when the test says so: no state is too brief to see.
    const attempts: (() => void)[] = []
    const down: ShareTransport = {
      host: () => Promise.reject(new TransportError('unavailable')),
      connect: () =>
        new Promise((_, reject) => attempts.push(() => reject(new TransportError('unavailable')))),
    }
    const { user } = view(down, `https://x.dev/blankleaf/#/s/${'A'.repeat(43)}.${soon()}.n`)
    const heading = () => screen.getByRole('heading', { name: /couldn’t reach the sharing/i })
    await waitFor(() => expect(attempts).toHaveLength(1))
    act(() => attempts[0]())
    await waitFor(() => expect(heading()).toHaveFocus())
    await user.click(screen.getByRole('button', { name: /try again/i }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/opening/i))
    await waitFor(() => expect(attempts).toHaveLength(2))
    act(() => attempts[1]())
    await waitFor(() => expect(heading()).toHaveFocus())
    expect(screen.getByRole('status')).toHaveTextContent(/couldn’t reach the sharing service/i)
  })
})

describe('a cool-down after too many wrong passwords', () => {
  /** Someone else with the link tries a wrong password, and hears back from the sender. */
  async function someoneGuessesWrong(link: string, t: ShareTransport) {
    const r = createReceiver({ parts: parseShareHash(new URL(link).hash)!, transport: t })
    await new Promise<void>((resolve) => {
      r.subscribe(() => {
        if (r.state().s === 'wrong-password') resolve()
      })
      r.submitPassword('not-the-password')
    })
    r.dispose()
  }

  /**
   * Five wrong tries (by anyone) start a cool-down, in which the sender's browser says to wait
   * before it looks at a password. This recipient then types the right one.
   */
  async function rightPasswordDuringCoolDown() {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const t = createMemoryTransport()
    const { link } = await host(t).create(note(), {
      expiresInMs: 3_600_000,
      password: 'kq7m-x3vr-p9tz',
    })
    for (let i = 0; i < 5; i++) await someoneGuessesWrong(link, t)
    const { user } = view(t, link)
    await user.type(screen.getByLabelText(/^password$/i), 'kq7mx3vrp9tz{Enter}')
    await screen.findByText(/too many wrong attempts/i)
    return user
  }

  it('says to wait, with the time left, and doesn’t call the password wrong', async () => {
    await rightPasswordDuringCoolDown()
    expect(screen.getByText(/too many wrong attempts/i)).toHaveTextContent(/try again in 0:30/i)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText(/^password$/i)).toBeValid()
  })

  it('after the cool-down, no alert: the password typed meanwhile opens the note', async () => {
    const user = await rightPasswordDuringCoolDown()
    await user.type(screen.getByLabelText(/^password$/i), 'kq7mx3vrp9tz')
    act(() => void vi.advanceTimersByTime(COOL_DOWN_START_MS))
    expect(screen.queryByText(/too many wrong attempts/i)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText(/^password$/i)).toBeValid()
    await user.click(screen.getByRole('button', { name: 'Open note' }))
    const editor = await screen.findByRole('textbox', { name: /shared note/i })
    expect(editor).toHaveTextContent('const retry = 3')
  })
})

describe('landmarks and keyboard reach (axe)', () => {
  const soon = () => (Math.ceil(Date.now() / 1000) + 300).toString(36)

  it('a card (the cut-off link, the password prompt) is the page’s main content', async () => {
    const { unmount } = render(<BrokenShareLink onClose={() => {}} />)
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('heading', { name: /incomplete/i }),
    )
    unmount()
    view(createMemoryTransport(), `https://x.dev/blankleaf/#/s/${'A'.repeat(43)}.${soon()}.p`)
    const heading = await screen.findByRole('heading', { name: /password/i })
    expect(screen.getByRole('main')).toContainElement(heading)
    expect(screen.getByRole('main')).toContainElement(screen.getByLabelText(/^password$/i))
  })

  it('the shared note’s scroller can be reached from the keyboard', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(
      note({ title: 'plan', content: '# Plan\n\n- [ ] call mum', mode: 'markdown' }),
      { expiresInMs: 300_000, password: null },
    )
    view(t, created.link)
    const main = await screen.findByRole('main', { name: 'Shared note' })
    expect(main).toHaveAttribute('tabindex', '0')
    // Read-only task boxes are named by their item.
    expect(await screen.findByRole('checkbox', { name: 'call mum' })).toBeDisabled()
  })

  it('shows the text in the editor’s font (monospace), not the page’s', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    view(t, created.link)
    const text = await screen.findByRole('textbox', { name: 'Shared note' })
    const font = text.closest<HTMLElement>('[style*="--editor-font:"]')
    expect(font?.style.getPropertyValue('--editor-font')).toBe(
      editorFontStack(DEFAULT_SETTINGS.editorFont),
    )
  })

  it('the source view’s text takes focus, and Tab moves on (it doesn’t indent)', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    const { user } = view(t, created.link)
    const text = await screen.findByRole('textbox', { name: 'Shared note' })
    expect(text).toHaveAttribute('tabindex', '0')
    text.focus()
    expect(text).toHaveFocus()
    await user.tab()
    expect(text).not.toHaveFocus()
    expect(text).toHaveTextContent(/^const retry = 3$/)
  })
})

describe('a way out of every state', () => {
  const soon = () => (Math.ceil(Date.now() / 1000) + 300).toString(36)
  const link = (flag: 'n' | 'p') =>
    `https://x.dev/blankleaf/#/s/${'A'.repeat(43)}.${soon()}.${flag}`
  const out = () => screen.getByRole('button', { name: /go to my notes/i })

  it('while asking for a password', async () => {
    view(createMemoryTransport(), link('p'))
    await screen.findByRole('heading', { name: /password/i })
    expect(out()).toBeInTheDocument()
  })

  it('when the sharing service can’t be reached, or connecting fails', async () => {
    for (const reason of ['unavailable', 'blocked'] as const) {
      const down: ShareTransport = {
        host: () => Promise.reject(new TransportError(reason)),
        connect: () => Promise.reject(new TransportError(reason)),
      }
      view(down, link('n'))
      await screen.findByRole('heading', { name: /couldn’t/i })
      expect(out()).toBeInTheDocument()
      cleanups.pop()!()
    }
  })

  it('while connecting', async () => {
    const pending: ShareTransport = {
      host: () => new Promise(() => {}),
      connect: () => new Promise(() => {}),
    }
    view(pending, link('n'))
    await screen.findByRole('heading', { name: /connecting|opening/i })
    expect(out()).toBeInTheDocument()
  })

  it('even when the card is taller than the screen (400% zoom, a phone on its side)', async () => {
    view(createMemoryTransport(), link('p'))
    await screen.findByRole('heading', { name: /password/i })
    // The page itself never scrolls (src/styles/index.css): the card's area has to.
    const main = screen.getByRole('main')
    expect(main).toHaveClass('h-dvh', 'overflow-y-auto')
    expect(main).toContainElement(out())
    // Where it fits, it stays where it was: centred, a little way down.
    expect(main.firstElementChild).toHaveClass('mx-auto', 'mt-[14vh]')
  })
})

describe('pull-to-refresh', () => {
  it('is held back while the share page is shown, and allowed again on leaving', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    const page = () => document.documentElement.style.getPropertyValue('overscroll-behavior-y')
    view(t, created.link)
    expect(page()).toBe('contain')
    cleanups.pop()!() // unmount the share page
    expect(page()).toBe('')
  })
})

describe('search engines', () => {
  it('tells crawlers not to index or follow a share page, and undoes it on leaving', async () => {
    const t = createMemoryTransport()
    const created = await host(t).create(note(), { expiresInMs: 300_000, password: null })
    const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content')
    document.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="index, follow">')
    view(t, created.link)
    expect(robots()).toBe('noindex, nofollow, noarchive')
    cleanups.pop()!() // unmount the share page
    expect(robots()).toBe('index, follow')
    document.head.querySelector('meta[name="robots"]')?.remove()
  })
})

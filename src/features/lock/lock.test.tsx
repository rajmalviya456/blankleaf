import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { fillDisk } from '../../../tests/fullDisk'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS, commandEnabled } from '../../commands/registry'
import { openDb, type BlankleafDB } from '../../db/db'
import { listVersions, saveVersion } from '../../db/versionsRepo'
import { editorFontStack } from '../../domain/defaults'
import { cleanLocked } from '../../domain/locked'
import { bootstrap } from '../../store/bootstrap'
import { registerStorage } from '../../store/dataReset'
import {
  startPersistence,
  type Persistence,
  type PersistenceOptions,
} from '../../store/persistence'
import { createAppStore, getStore, initStore } from '../../store/store'
import { savingWorksAgain, toastStore } from '../../ui/toast'
import { backupText, parseBackup } from '../backup/backup'
import { searchNotes } from '../sidebar/search'
import { phoneStore } from '../phone/phoneStore'
import type { ShareHost } from '../share/host'
import { setShareHost } from '../share/shareStore'
import { padStore } from '../pad/padStore'
import {
  __setLockIterations,
  LOCK_ITERATIONS,
  newLockKey,
  seal,
  unseal,
  WrongPasswordError,
} from './lockCrypto'
import * as lockCrypto from './lockCrypto'
import { LockDialog } from './LockDialog'
import * as locking from './lockNote'
import { LOCKED_TITLE, lockNote } from './lockNote'
import { lockStore } from './lockStore'

/** Long enough for the page to redraw, when a button that has focus may lose it. */
const redrawn = () => new Promise((r) => setTimeout(r, 50))

const SECRET = 'my bank pin is 4921'
const PASSWORD = 'correct horse'

beforeAll(() => __setLockIterations(1000))
afterAll(() => __setLockIterations(LOCK_ITERATIONS))

let db: BlankleafDB
let persistence: Persistence
let media: ReturnType<typeof stubMedia> | undefined

function setup(patch = {}, delays: PersistenceOptions = { contentDelay: 0, sessionDelay: 0 }) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: SECRET, ...patch })
  persistence = startPersistence(store, db, delays)
  registerStorage(db, persistence)
  return { store, s, id }
}

beforeEach(() => {
  db = openDb(`lock-${Math.random()}`)
  localStorage.clear()
})
afterEach(async () => {
  media?.restore()
  media = undefined
  act(() => lockStore.getState().close())
  phoneStore.setState({ stack: [] })
  persistence?.stop()
  registerStorage(null, null)
  db.close()
  await db.delete()
})

describe('encryption', () => {
  it('uses a strong key derivation by default', () => {
    expect(LOCK_ITERATIONS).toBeGreaterThanOrEqual(600_000)
  })

  it('opens with the right password only', async () => {
    const lock = await newLockKey(PASSWORD, 'n1')
    const locked = await seal(lock, SECRET)
    expect((await unseal(PASSWORD, locked)).text).toBe(SECRET)
    await expect(unseal('wrong password', locked)).rejects.toBeInstanceOf(WrongPasswordError)
  })

  it('never contains the text, and differs every time', async () => {
    const lock = await newLockKey(PASSWORD, 'n1')
    const a = await seal(lock, SECRET)
    const b = await seal(lock, SECRET)
    expect(JSON.stringify(a)).not.toContain('bank')
    expect(atob(a.data)).not.toContain('bank')
    expect(a.iv).not.toBe(b.iv)
    expect(a.data).not.toBe(b.data)
  })

  it('detects tampering', async () => {
    const locked = await seal(await newLockKey(PASSWORD, 'n1'), SECRET)
    const bytes = Uint8Array.from(atob(locked.data), (c) => c.charCodeAt(0))
    bytes[0] ^= 1
    const altered = { ...locked, data: btoa(String.fromCharCode(...bytes)) }
    await expect(unseal(PASSWORD, altered)).rejects.toBeInstanceOf(WrongPasswordError)
  })

  it('handles long text and every language', async () => {
    const text = 'नमस्ते 🌿 '.repeat(20_000)
    const lock = await newLockKey(PASSWORD, 'n1')
    expect((await unseal(PASSWORD, await seal(lock, text))).text).toBe(text)
  })

  it('rejects damaged or hostile locked data from files', () => {
    const ok = { v: 1, salt: 'AAAA', iv: 'AAAA', data: 'AAAA', iterations: 600_000, origin: 'n1' }
    expect(cleanLocked(ok)).toEqual(ok)
    expect(cleanLocked({ ...ok, iterations: 1e12 })).toBeUndefined()
    expect(cleanLocked({ ...ok, data: '<script>' })).toBeUndefined()
    expect(cleanLocked('nope')).toBeUndefined()
  })
})

describe('locking a note leaves no readable copy', () => {
  it('in memory, storage, versions, search or backups', async () => {
    const { s, id } = setup()
    await persistence.flush()
    await saveVersion(db, id, 'an older secret', 5)
    lockStore.getState().open(id)
    await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    await persistence.flush()

    const note = s().notes[id]
    expect(note.content).toBe('')
    expect(note.title).toBe(LOCKED_TITLE) // not the note's first line
    expect(JSON.stringify(s().notes)).not.toContain('bank')
    expect(JSON.stringify(await db.notes.toArray())).not.toContain('bank')
    expect(await listVersions(db, id)).toEqual([])
    expect(JSON.stringify(Object.values(localStorage))).not.toContain('bank')
    expect(searchNotes(Object.values(s().notes), 'bank')).toEqual([])
    const { text } = backupText(Object.values(s().notes), s().settings, 1, [])
    expect(text).not.toContain('bank')
  })

  it('keeps a title the user chose', async () => {
    const { s, id } = setup({ title: 'Passwords' })
    lockStore.getState().open(id)
    await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    expect(s().notes[id].title).toBe('Passwords')
  })

  it('drops a title made from the text, as a copy’s is, and keeps one typed', async () => {
    const { s, id } = setup()
    const lockIt = async (noteId: string) => {
      lockStore.getState().open(noteId)
      await lockNote(noteId, PASSWORD)
      act(() => lockStore.getState().close())
    }
    const copy = s().duplicateNote(id)
    expect(s().notes[copy].title).toBe(`${SECRET} (copy)`)
    await lockIt(copy)
    await persistence.flush()
    expect(s().notes[copy].title).not.toContain('bank')
    expect(searchNotes([s().notes[copy]], 'bank')).toEqual([])
    expect(JSON.stringify(await db.notes.get(copy))).not.toContain('bank')

    // Typed by the person, even ending like a copy's: that one stays.
    const named = s().duplicateNote(id)
    act(() => s().renameNote(named, 'Bank PIN (copy)'))
    await lockIt(named)
    expect(s().notes[named].title).toBe('Bank PIN (copy)')
  })

  it('drops made titles saved before titles were marked: copies, conflict copies, shares', async () => {
    const { s } = setup()
    for (const ending of ['(copy)', '(conflict copy)', '(shared)']) {
      const id = s().newNote({ title: `${SECRET} ${ending}`, content: SECRET })
      lockStore.getState().open(id)
      await lockNote(id, PASSWORD)
      act(() => lockStore.getState().close())
      expect(s().notes[id].title).toBe(LOCKED_TITLE)
    }
  })

  it('survives a backup and can still be opened afterwards', async () => {
    const { s, id } = setup()
    lockStore.getState().open(id)
    await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    const restored = parseBackup(backupText(Object.values(s().notes), s().settings, 1, []).text)
    const note = restored.notes.find((n) => n.id === id)!
    expect((await unseal(PASSWORD, note.locked!)).text).toBe(SECRET)
  })

  it('is never treated as an empty note and thrown away', async () => {
    const { s, id } = setup()
    s().newNote({ content: 'keep a tab open' })
    lockStore.getState().open(id)
    await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    act(() => s().renameNote(id, ''))
    act(() => s().closeTab(id))
    await persistence.flush()
    expect(s().notes[id]?.locked).toBeDefined()
    expect(await db.notes.get(id)).toBeDefined()
  })

  it('hides actions that need the text', async () => {
    const { s, id } = setup()
    lockStore.getState().open(id)
    await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    for (const c of ['note.share', 'note.print', 'note.export', 'data.exportDocx', 'note.history'])
      expect(
        commandEnabled(
          COMMANDS.find((x) => x.id === c)!,
          s(),
        ),
        c,
      ).toBe(false)
    expect(s().duplicateNote(id)).toBe(id)
  })
})

describe.each([
  ['laptop', false],
  ['phone', true],
])('using a locked note (%s)', (_, phone) => {
  it('asks for the password, then edits stay encrypted', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, id } = setup()
    lockStore.getState().open(id)
    await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    const user = userEvent.setup()
    const { container } = render(<App />)
    const field = await screen.findByLabelText('Password')
    expect(container).not.toHaveTextContent('bank')

    await user.type(field, 'not it{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That password isn’t right. Try again.',
    )

    await user.clear(field)
    await user.type(field, `${PASSWORD}{Enter}`)
    await waitFor(() => expect(container).toHaveTextContent(SECRET))

    const before = s().notes[id].locked
    await user.click(container.querySelector('.cm-content')!)
    await user.keyboard(' more')
    await waitFor(() => expect(s().notes[id].locked).not.toEqual(before))
    expect(s().notes[id].content).toBe('')
    expect((await unseal(PASSWORD, s().notes[id].locked!)).text).toContain('more')

    await user.click(screen.getByRole('button', { name: 'Lock now' }))
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    expect(container).not.toHaveTextContent('bank')
  })
})

describe('focus on a locked note', () => {
  async function locked() {
    const ctx = setup()
    lockStore.getState().open(ctx.id)
    await lockNote(ctx.id, PASSWORD)
    act(() => lockStore.getState().close())
    return ctx
  }

  it('goes to its Password field as the app opens on it', async () => {
    await locked()
    render(<App />)
    expect(await screen.findByLabelText('Password')).toHaveFocus()
  })

  it('goes back to the Password field after Lock now', async () => {
    await locked()
    const user = userEvent.setup()
    render(<App />)
    await user.type(await screen.findByLabelText('Password'), `${PASSWORD}{Enter}`)
    await user.click(await screen.findByRole('button', { name: 'Lock now' }))
    expect(await screen.findByLabelText('Password')).toHaveFocus()
  })

  it('goes to the Password field once the Lock dialog closes', async () => {
    const { id } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => lockStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
    await user.type(within(dialog).getByLabelText('Repeat password'), PASSWORD)
    await user.click(within(dialog).getByRole('checkbox'))
    await user.click(within(dialog).getByRole('button', { name: 'Lock note' }))
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveFocus())
  })

  it('stays on the tabs while the arrow keys move along them', async () => {
    const { s, id } = await locked()
    s().newNote({ content: 'another note' })
    const user = userEvent.setup()
    render(<App />)
    const tabs = screen.getAllByRole('tab')
    act(() => tabs.find((t) => t.getAttribute('aria-selected') === 'true')!.focus())
    await user.keyboard('{ArrowLeft}')
    await screen.findByLabelText('Password')
    expect(s().session.activeTabId).toBe(id)
    expect(document.activeElement).toHaveAttribute('role', 'tab')
  })

  it('says a wrong password beside the field, until it’s typed again', async () => {
    await locked()
    const user = userEvent.setup()
    render(<App />)
    const field = await screen.findByLabelText('Password')
    await user.type(field, 'not it{Enter}')
    const alert = await screen.findByRole('alert')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription(alert.textContent!)
    await user.type(field, 'x')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field).toHaveAttribute('aria-invalid', 'false')
  })

  it('stays on Unlock while a wrong password is checked', async () => {
    await locked()
    // Checked only once the page has redrawn, as a real key derivation takes that long.
    const real = lockCrypto.unseal
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    vi.spyOn(lockCrypto, 'unseal').mockImplementation(async (...args) => {
      await held
      return real(...args)
    })
    onTestFinished(() => void vi.restoreAllMocks())
    const user = userEvent.setup()
    render(<App />)
    await user.type(await screen.findByLabelText('Password'), 'not it')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Unlock' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Unlocking…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await redrawn()
    release()
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Unlock' })).toHaveFocus()
  })
})

it('removing the lock gives the note back as normal text', async () => {
  const { s, id } = setup()
  lockStore.getState().open(id)
  await lockNote(id, PASSWORD)
  act(() => lockStore.getState().close())
  const user = userEvent.setup()
  render(<App />)
  await user.type(await screen.findByLabelText('Password'), `${PASSWORD}{Enter}`)
  await user.click(await screen.findByRole('button', { name: 'Remove lock' }))
  expect(s().notes[id].content).toBe(SECRET)
  expect(s().notes[id].locked).toBeUndefined()
})

it('an unlocked note is shown in its own font, like any other note', async () => {
  const { id } = setup({ font: 'serif' })
  lockStore.getState().open(id)
  await lockNote(id, PASSWORD)
  act(() => lockStore.getState().close())
  const user = userEvent.setup()
  const { container } = render(<App />)
  await user.type(await screen.findByLabelText('Password'), `${PASSWORD}{Enter}`)
  await waitFor(() => expect(container).toHaveTextContent(SECRET))
  const editor = container.querySelector('.cm-editor')!
  const font = editor.closest<HTMLElement>('[style*="--editor-font:"]')
  expect(font?.style.getPropertyValue('--editor-font')).toBe(editorFontStack('serif'))
})

it('words typed just before leaving the page are saved as soon as they’re sealed', async () => {
  // The app's own save delays: a write that waits them out may never happen.
  const { store, id } = setup({}, {})
  lockStore.getState().open(id)
  await lockNote(id, PASSWORD)
  act(() => lockStore.getState().close())
  const user = userEvent.setup()
  const { container } = render(<App />)
  await user.type(await screen.findByLabelText('Password'), `${PASSWORD}{Enter}`)
  await waitFor(() => expect(container).toHaveTextContent(SECRET))
  await user.click(container.querySelector('.cm-content')!)
  await user.keyboard(' last words')

  let sealedAt = 0
  let savedAt = 0
  store.subscribe((next, prev) => {
    if (next.notes[id]?.locked !== prev.notes[id]?.locked) sealedAt = performance.now()
  })
  persistence.onWrite((e) => {
    if (e.t === 'note' && e.id === id) savedAt = performance.now()
  })
  window.dispatchEvent(new Event('pagehide'))
  await waitFor(() => expect(savedAt).toBeGreaterThan(0))
  // Not after the 300 ms save delay: the page may be gone by then.
  expect(savedAt - sealedAt).toBeLessThan(300)
  const stored = await db.notes.get(id)
  expect((await unseal(PASSWORD, stored!.locked!)).text).toContain('last words')
})

describe('a storage problem while locking', () => {
  const storageFull = () =>
    vi.spyOn(db.versions, 'where').mockImplementation(() => {
      throw new DOMException('Storage is full', 'QuotaExceededError')
    })
  afterEach(() => vi.restoreAllMocks())

  async function lockInDialog(id: string) {
    const user = userEvent.setup()
    act(() => lockStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
    await user.type(within(dialog).getByLabelText('Repeat password'), PASSWORD)
    await user.click(within(dialog).getByRole('checkbox'))
    await user.click(within(dialog).getByRole('button', { name: 'Lock note' }))
    return dialog
  }

  it('says the note is locked, never sticks, and removes the versions when tried again', async () => {
    const { s, id } = setup()
    await persistence.flush()
    await saveVersion(db, id, 'an older secret', 5)
    const full = storageFull()
    render(<App />)
    const dialog = await lockInDialog(id)
    await waitFor(() => expect(s().notes[id].locked).toBeDefined())
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    const said = toastStore.getState().toasts.map((t) => t.msg)
    expect(said.join(' ')).not.toMatch(/hasn’t changed/)
    expect(said.at(-1)).toMatch(/^Note locked\. .*versions/)

    // Locked by then (in another window, say): Lock closes the dialog, and tries again.
    full.mockRestore()
    const again = await lockInDialog(id)
    await waitFor(() => expect(again).not.toBeInTheDocument())
    expect(await listVersions(db, id)).toEqual([])
  })

  it('removes the versions it couldn’t once a later save goes through', async () => {
    const { s, id } = setup()
    await persistence.flush()
    await saveVersion(db, id, 'an older secret', 5)
    const full = storageFull()
    lockStore.getState().open(id)
    expect(await lockNote(id, PASSWORD)).toEqual({ outcome: 'locked', left: ['versions'] })
    act(() => lockStore.getState().close())
    // The lock's own save settles while storage is still full: its try fails too.
    await waitFor(() => expect(s().ui.saveStatus).toBe('saved'))
    full.mockRestore()
    expect(await listVersions(db, id)).toHaveLength(1)
    act(() => s().togglePin(id))
    await waitFor(async () => expect(await listVersions(db, id)).toEqual([]))
  })

  it('says so when a share link couldn’t be stopped, and stops it after a later save', async () => {
    const { s, id } = setup()
    const stop = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined)
    setShareHost({
      active: () => [{ id: 'link-1', noteId: id }],
      refresh: async () => {},
      stop,
    } as unknown as ShareHost)
    try {
      render(<LockDialog />)
      await lockInDialog(id)
      await waitFor(() =>
        expect(toastStore.getState().toasts.at(-1)?.msg).toBe(
          'Note locked. Its share links couldn’t all be stopped yet. Blankleaf will try again.',
        ),
      )
      act(() => s().togglePin(id))
      await waitFor(() => expect(stop).toHaveBeenCalledTimes(2))
    } finally {
      setShareHost(null)
    }
  })

  it('with the disk full, says the locked copy isn’t saved, and a restart still opens it locked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { s, id } = setup()
    act(() => s().updateContent(id, `${SECRET}.`))
    await persistence.flush()
    expect((await db.notes.get(id))?.content).toContain(SECRET)
    fillDisk()
    lockStore.getState().open(id)
    const result = await lockNote(id, PASSWORD)
    act(() => lockStore.getState().close())
    expect(result).not.toEqual({ outcome: 'locked', left: [] })
    expect(result).toEqual({ outcome: 'locked', left: ['note'] })
    // The readable copy is still stored, until there's room for the locked one.
    expect((await db.notes.get(id))?.content).toContain(SECRET)
    // The window is gone without a page hide (a crash, say), and opens again, the disk still full.
    persistence.stop()
    const again = await bootstrap(Date.now(), () => openDb(db.name))
    try {
      expect(again.state.notes[id].locked).toBeDefined()
      expect(JSON.stringify(again.state.notes)).not.toContain(SECRET)
    } finally {
      again.db?.close()
    }
  })

  it('the dialog says plainly when the locked copy couldn’t be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { s, id } = setup()
    act(() => s().updateContent(id, `${SECRET}.`))
    await persistence.flush()
    fillDisk()
    render(<LockDialog />)
    await lockInDialog(id)
    await waitFor(() =>
      expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(
        /^Note locked here, but the locked copy isn’t saved yet/,
      ),
    )
    const said = toastStore.getState().toasts.at(-1)!
    expect(said.msg).toMatch(/readable text .* this browser’s storage until there’s space/)
    expect(said.msg).not.toMatch(/^Note locked\.$/)
    // Once saving works again the locked copy is stored: the message goes with it.
    act(() => savingWorksAgain())
    expect(toastStore.getState().toasts.map((t) => t.msg)).not.toContainEqual(
      expect.stringMatching(/locked copy isn’t saved yet/),
    )
  })

  it('a locked note that still has versions (from before a restart) loses them when shown', async () => {
    const { s, id } = setup()
    await persistence.flush()
    await saveVersion(db, id, 'an older secret', 5)
    const sealed = await seal(await newLockKey(PASSWORD, id), SECRET)
    act(() => s().applyLock(id, sealed, LOCKED_TITLE))
    render(<App />)
    await screen.findByLabelText('Password')
    await waitFor(async () => expect(await listVersions(db, id)).toEqual([]))
  })
})

it('the lock warning says a tagged note’s tags stay readable, as its title does', async () => {
  const { s, id } = setup({ title: 'Bank', tags: ['money'] })
  render(<LockDialog />)
  act(() => lockStore.getState().open(id))
  const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
  expect(dialog).toHaveAccessibleDescription(/A title you chose and the note’s tags stay visible\./)
  act(() => s().setNoteTags(id, []))
  expect(dialog).toHaveAccessibleDescription(/A title you chose stays visible\./)
  expect(dialog).not.toHaveAccessibleDescription(/tags/)
})

it('Lock note keeps focus while it works, and after it fails', async () => {
  const { id } = setup()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(locking, 'lockNote').mockImplementation(async () => {
    await redrawn()
    throw new Error('no room')
  })
  const user = userEvent.setup()
  render(<LockDialog />)
  act(() => lockStore.getState().open(id))
  const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
  await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
  await user.type(within(dialog).getByLabelText('Repeat password'), PASSWORD)
  await user.click(within(dialog).getByRole('checkbox'))
  await user.click(within(dialog).getByRole('button', { name: 'Lock note' }))
  await waitFor(() => expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/^Couldn’t lock/))
  expect(within(dialog).getByRole('button', { name: 'Lock note' })).toHaveFocus()
  vi.restoreAllMocks()
})

it('the lock dialog insists on a matching password and the warning', async () => {
  const { s, id } = setup()
  const user = userEvent.setup()
  render(<App />)
  act(() => lockStore.getState().open(id))
  const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
  expect(dialog).toHaveTextContent('gone for good')
  const button = within(dialog).getByRole('button', { name: 'Lock note' })
  await user.type(within(dialog).getByLabelText('Password'), 'short')
  expect(within(dialog).getByText(/at least 8/)).toBeInTheDocument()
  await user.clear(within(dialog).getByLabelText('Password'))
  await user.type(within(dialog).getByLabelText('Password'), PASSWORD)
  await user.type(within(dialog).getByLabelText('Repeat password'), 'different one')
  expect(within(dialog).getByText(/don’t match/)).toBeInTheDocument()
  await user.clear(within(dialog).getByLabelText('Repeat password'))
  await user.type(within(dialog).getByLabelText('Repeat password'), PASSWORD)
  expect(button).toBeDisabled()
  await user.click(within(dialog).getByRole('checkbox'))
  expect(button).toBeEnabled()
  await user.click(button)
  await waitFor(() => expect(s().notes[id].locked).toBeDefined())
  vi.restoreAllMocks()
})

describe('a live pad note', () => {
  const live = (role: 'owner' | 'guest') => ({ pad: { id: 'pad-1', role, state: 'live' as const } })
  afterEach(() => padStore.setState({ dialog: null, busy: false }))

  it('locking a live pad note asks to stop the pad first', async () => {
    const { s, id } = setup(live('owner'))
    const user = userEvent.setup()
    render(<LockDialog />)
    act(() => lockStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
    expect(dialog).toHaveAccessibleDescription(/^Stop the live pad first\./)
    expect(within(dialog).queryByLabelText('Password')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Lock note' })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Stop live pad…' }))
    expect(lockStore.getState().noteId).toBeNull()
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'stop' })
    expect(s().notes[id].locked).toBeUndefined()
  })

  it('a guest’s live copy asks to leave the pad first', async () => {
    const { id } = setup(live('guest'))
    const user = userEvent.setup()
    render(<LockDialog />)
    act(() => lockStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
    expect(dialog).toHaveAccessibleDescription(/^Leave the live pad first\./)
    await user.click(within(dialog).getByRole('button', { name: 'Leave pad…' }))
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'leave' })
  })

  it('the palette’s Lock asks the same, and the form comes back once the pad has stopped', async () => {
    const { s, id } = setup(live('owner'))
    render(<LockDialog />)
    const lock = COMMANDS.find((c) => c.id === 'note.lock')!
    act(() => lock.run({ store: getStore() }))
    const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
    expect(dialog).toHaveTextContent('Stop the live pad first.')
    const ended = {
      ...s().notes[id],
      pad: { id: 'pad-1', role: 'owner' as const, state: 'closed' as const },
    }
    act(() => getStore().setState({ notes: { ...s().notes, [id]: ended } }))
    expect(within(dialog).getByLabelText('Password')).toBeInTheDocument()
  })

  it('Stop takes you to the Stop live pad dialog, with focus in it', async () => {
    const { id } = setup(live('owner'))
    const user = userEvent.setup()
    render(<App />)
    act(() => lockStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Lock with password' })
    await user.click(within(dialog).getByRole('button', { name: 'Stop live pad…' }))
    const stop = await screen.findByRole('dialog', { name: /Stop/ })
    await redrawn()
    expect(screen.queryByRole('dialog', { name: 'Lock with password' })).toBeNull()
    expect(stop).toContainElement(document.activeElement as HTMLElement)
  })

  it('lockNote refuses a live pad note, from anywhere', async () => {
    const { s, id } = setup(live('owner'))
    act(() => lockStore.getState().open(id))
    await expect(lockNote(id, PASSWORD)).rejects.toThrow(/live pad/)
    expect(s().notes[id].locked).toBeUndefined()
    expect(s().notes[id].content).toBe(SECRET)
  })
})

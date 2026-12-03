import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onTestFinished } from 'vitest'
import { fillDisk } from '../../../tests/fullDisk'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { openDb, type BlankleafDB } from '../../db/db'
import { listVersions } from '../../db/versionsRepo'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, getStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import * as actions from './actions'
import { exportAll, exportNote, importFileList } from './actions'
import { buildBackup, planImport } from './backup'
import { ImportDialog } from './ImportDialog'
import { importStore } from './importStore'

function setup() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const a = s().newNote()
  s().updateContent(a, 'existing note')
  // Written a minute ago: a backup's times are never later than now, so one read in the same
  // millisecond as the note was made couldn't be newer than it.
  store.setState({
    notes: { ...s().notes, [a]: { ...s().notes[a], updatedAt: Date.now() - 60_000 } },
  })
  render(<ImportDialog />)
  return { s, a, user: userEvent.setup() }
}

const file = (name: string, text: string) => new File([text], name, { type: 'text/plain' })

// Each test starts with no backup shown, and none waiting its turn.
afterEach(() =>
  act(() =>
    importStore.setState({ open: false, plan: null, error: null, encrypted: null, waiting: [] }),
  ),
)

describe('importing files', () => {
  beforeEach(() => toastStore.getState().clear())

  it('import of invalid file leaves db unchanged', async () => {
    const { s } = setup()
    const before = Object.keys(s().notes).length
    await act(() =>
      importFileList([file('broken.json', '{"app":"blankleaf","schemaVersion":1,"notes":"x"}')]),
    )
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(dialog).toHaveTextContent(/damaged/i)
    expect(Object.keys(s().notes)).toHaveLength(before)
  })

  it('shows a summary for a backup and applies it', async () => {
    const { s, a, user } = setup()
    const newer = {
      ...s().notes[a],
      content: 'from backup',
      updatedAt: s().notes[a].updatedAt + 1000,
    }
    const extra = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'brand new' }
    const backup = buildBackup([newer, extra], DEFAULT_SETTINGS, 1)
    await act(() => importFileList([file('blankleaf-backup.json', JSON.stringify(backup))]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(dialog).toHaveTextContent('1 new')
    expect(dialog).toHaveTextContent('1 updated')
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(s().notes[a].content).toBe('from backup')
    expect(s().notes[extra.id].content).toBe('brand new')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('leaves out a locked copy of a live pad note, and says why', async () => {
    const { s, a, user } = setup()
    const pad = { id: 'p', role: 'guest', state: 'live' } as const
    getStore().setState({ notes: { ...s().notes, [a]: { ...s().notes[a], pad } } })
    const locked = { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1000, origin: a } as const
    const copy = {
      ...s().notes[a],
      pad: undefined,
      content: '',
      locked,
      updatedAt: s().notes[a].updatedAt + 1000,
    }
    const extra = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'brand new' }
    const backup = buildBackup([copy, extra], DEFAULT_SETTINGS, 1)
    await act(() => importFileList([file('blankleaf-backup.json', JSON.stringify(backup))]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(s().notes[a]).toMatchObject({ content: 'existing note', pad })
    expect(s().notes[a].locked).toBeUndefined()
    expect(toastStore.getState().toasts.map((t) => [t.msg, t.tone])).toEqual([
      [
        'Imported 1 note. 1 locked note wasn’t imported: it’s a live pad here. Stop the pad, then import again.',
        'warn',
      ],
    ])
  })

  it('only restores notes deleted here when asked', async () => {
    const { s, user } = setup()
    const gone = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'deleted here' }
    const backup = buildBackup([gone], DEFAULT_SETTINGS, 1)
    await act(() =>
      importFileList([file('b.json', JSON.stringify(backup))], {
        tombstoneIds: new Set([gone.id]),
      }),
    )
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    await user.click(within(dialog).getByRole('checkbox', { name: /also restore 1 note/i }))
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(s().notes[gone.id]?.content).toBe('deleted here')
  })

  it('the backup password field has an outline that stands out (3:1)', async () => {
    setup()
    act(() => importStore.getState().show({ fileName: 'backup.json', encrypted: 'sealed' }))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    const field = within(dialog).getByLabelText('Backup password')
    expect(field).toHaveClass('border-border-field')
    expect(field).not.toHaveClass('border-border')
    act(() => importStore.getState().close())
  })

  it('recognises a backup by its content even without a .json name', async () => {
    setup()
    const backup = buildBackup(
      [{ ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'x' }],
      DEFAULT_SETTINGS,
      1,
    )
    await act(() => importFileList([file('backup-copy', JSON.stringify(backup))]))
    expect(await screen.findByRole('dialog', { name: /import/i })).toHaveTextContent('1 new')
  })

  it('plain text files become notes and open as tabs', async () => {
    const { s } = setup()
    await act(() => importFileList([file('todo.md', '# Todo'), file('run.sh', 'echo hi')]))
    const titles = s().session.openTabIds.map((id) => s().notes[id].title)
    expect(titles).toEqual(expect.arrayContaining(['todo', 'run']))
    expect(Object.values(s().notes).find((n) => n.title === 'run')?.language).toBe('shell')
  })

  it('refuses binary files with a message', async () => {
    const { s } = setup()
    const before = Object.keys(s().notes).length
    await act(() => importFileList([file('img.png', 'PNG\0\0\0')]))
    expect(Object.keys(s().notes)).toHaveLength(before)
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/img\.png/)
  })
})

/** An encrypted backup that no password opens. */
const SEALED = JSON.stringify({
  app: 'blankleaf',
  encrypted: {
    v: 1,
    salt: btoa('0123456789abcdef'),
    iterations: 1,
    iv: btoa('0123456789ab'),
    gzip: false,
    data: btoa('not really encrypted'),
  },
})

describe('each backup shown starts fresh', () => {
  afterEach(() => act(() => importStore.getState().close()))

  // Back on a phone closes the dialog through the store, not through the dialog itself.
  it('even after Back: “Also restore” isn’t still ticked', async () => {
    const { user } = setup()
    const gone = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'deleted here' }
    const plan = planImport({}, new Set([gone.id]), buildBackup([gone], DEFAULT_SETTINGS, 1))
    act(() => importStore.getState().show({ fileName: 'a.json', plan }))
    const box = () => screen.getByRole('checkbox', { name: /also restore 1 note/i })
    await user.click(box())
    act(() => importStore.getState().close())
    act(() => importStore.getState().show({ fileName: 'b.json', plan }))
    expect(box()).not.toBeChecked()
  })

  it('even after Back: no password from last time, and no “That password isn’t right”', async () => {
    const { user } = setup()
    act(() => importStore.getState().show({ fileName: 'a.json', encrypted: SEALED }))
    await user.type(screen.getByLabelText('Backup password'), 'a guess{Enter}')
    expect(await screen.findByText('That password isn’t right. Try again.')).toBeInTheDocument()
    act(() => importStore.getState().close())
    act(() => importStore.getState().show({ fileName: 'b.json', encrypted: SEALED }))
    expect(screen.getByLabelText('Backup password')).toHaveValue('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Open backup keeps focus while a wrong password is tried', async () => {
    const { user } = setup()
    // Checked once the page has redrawn, as a real key derivation takes that long.
    const real = actions.unlockImport
    vi.spyOn(actions, 'unlockImport').mockImplementation(async (password) => {
      await new Promise((r) => setTimeout(r, 50))
      return real(password)
    })
    onTestFinished(() => void vi.restoreAllMocks())
    act(() => importStore.getState().show({ fileName: 'a.json', encrypted: SEALED }))
    await user.type(screen.getByLabelText('Backup password'), 'a guess')
    await user.click(screen.getByRole('button', { name: 'Open backup' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Open backup' })).toHaveFocus()
  })

  it('and a second backup dropped while one is shown waits its turn, with nothing ticked', async () => {
    const { user } = setup()
    const gone = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'deleted here' }
    const plan = () => planImport({}, new Set([gone.id]), buildBackup([gone], DEFAULT_SETTINGS, 1))
    act(() => importStore.getState().offer('a.json', () => ({ plan: plan() })))
    await user.click(screen.getByRole('checkbox', { name: /also restore/i }))
    act(() => importStore.getState().offer('b.json', () => ({ plan: plan() })))
    expect(screen.getByRole('checkbox', { name: /also restore/i })).toBeChecked()
    act(() => importStore.getState().close())
    const next = await screen.findByRole('dialog', { name: 'Import backup 2 of 2' })
    expect(next).toHaveTextContent('b.json')
    expect(within(next).getByRole('checkbox', { name: /also restore/i })).not.toBeChecked()
  })
})

describe('several backups picked at once', () => {
  beforeEach(() => toastStore.getState().clear())

  const T = Date.UTC(2026, 0, 1)
  const backupOf = (name: string, content: string, id?: string, updatedAt = T) =>
    file(
      name,
      JSON.stringify(
        buildBackup(
          [{ ...newNoteDraft(5, DEFAULT_SETTINGS, id), content, updatedAt }],
          DEFAULT_SETTINGS,
          10,
        ),
      ),
    )
  const contents = (s: ReturnType<typeof setup>['s']) =>
    Object.values(s().notes).map((n) => n.content)
  const importButton = (dialog: HTMLElement) =>
    within(dialog).getByRole('button', { name: /^import$/i })

  it('are offered one after another, so each one’s notes can come in', async () => {
    const { s, user } = setup()
    await act(() => importFileList([backupOf('a.json', 'from A'), backupOf('b.json', 'from B')]))
    const first = await screen.findByRole('dialog', { name: /import backup/i })
    expect(first).toHaveTextContent('a.json')
    expect(first).toHaveAccessibleName('Import backup 1 of 2')
    await user.click(importButton(first))
    const second = await screen.findByRole('dialog', { name: 'Import backup 2 of 2' })
    expect(second).toHaveTextContent('b.json')
    await user.click(importButton(second))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(contents(s)).toEqual(expect.arrayContaining(['from A', 'from B']))
  })

  it('cancelling one moves on to the next', async () => {
    const { s, user } = setup()
    await act(() => importFileList([backupOf('a.json', 'from A'), backupOf('b.json', 'from B')]))
    const first = await screen.findByRole('dialog', { name: 'Import backup 1 of 2' })
    await user.click(within(first).getByRole('button', { name: 'Cancel' }))
    await user.click(importButton(await screen.findByRole('dialog', { name: /2 of 2/ })))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(contents(s)).toContain('from B')
    expect(contents(s)).not.toContain('from A')
  })

  it('an encrypted one asks for its own password in its turn; Escape moves on', async () => {
    const { user } = setup()
    await act(() => importFileList([file('sealed.json', SEALED), backupOf('b.json', 'from B')]))
    const first = await screen.findByRole('dialog', { name: 'Import backup 1 of 2' })
    expect(within(first).getByLabelText('Backup password')).toHaveFocus()
    await user.keyboard('{Escape}')
    const second = await screen.findByRole('dialog', { name: 'Import backup 2 of 2' })
    expect(second).toHaveTextContent('1 new note will be added')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('each says what it would change once the ones before it are in', async () => {
    const { user } = setup()
    const id = crypto.randomUUID()
    await act(() =>
      importFileList([
        backupOf('new.json', 'newer', id, T + 9),
        backupOf('old.json', 'older', id, T + 7),
      ]),
    )
    const first = await screen.findByRole('dialog', { name: /1 of 2/ })
    expect(first).toHaveTextContent('1 new note will be added')
    await user.click(importButton(first))
    const second = await screen.findByRole('dialog', { name: /2 of 2/ })
    expect(second).toHaveTextContent('1 skipped — your copy here is newer')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('on a phone, Back closes each in turn, the next one too', async () => {
    const media = stubMedia({ phone: true })
    onTestFinished(() => media.restore())
    initStore(createAppStore()).getState().newNote()
    render(<App />)
    await act(() => importFileList([backupOf('a.json', 'from A'), backupOf('b.json', 'from B')]))
    await screen.findByRole('dialog', { name: /1 of 2/ })
    await back()
    await screen.findByRole('dialog', { name: /2 of 2/ })
    await back()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

/** The phone's Back button: jsdom fires popstate a moment after history.back(). */
async function back() {
  await act(async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
    history.back()
    await popped
  })
}

describe('notes in Trash in the backup', () => {
  beforeEach(() => toastStore.getState().clear())

  it('are counted as going to Trash, not as new, in the summary and the toast', async () => {
    const { user } = setup()
    const now = Date.now()
    const note = (content: string, deletedAt: number | null = null) => ({
      ...newNoteDraft(now - 5000, DEFAULT_SETTINGS),
      content,
      deletedAt,
    })
    const backup = buildBackup(
      [note('fresh'), note('old idea', now - 2000), note('older idea', now - 3000)],
      DEFAULT_SETTINGS,
      now,
    )
    await act(() => importFileList([file('b.json', JSON.stringify(backup))]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(dialog).toHaveTextContent('1 new note will be added')
    expect(dialog).toHaveTextContent(/2 go to Trash/)
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe('Imported 3 notes, 2 of them to Trash.')
  })

  it('say so when one open here goes to Trash, closing its tab', async () => {
    const { s, a, user } = setup()
    const at = s().notes[a].updatedAt + 1000
    const binned = { ...s().notes[a], content: 'thrown away there', updatedAt: at, deletedAt: at }
    const backup = buildBackup([binned], DEFAULT_SETTINGS, at)
    await act(() => importFileList([file('b.json', JSON.stringify(backup))]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(dialog).toHaveTextContent(/1 goes to Trash/)
    expect(dialog).toHaveTextContent(/open here/)
    expect(dialog).not.toHaveTextContent(/updated/)
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(s().session.openTabIds).not.toContain(a)
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe(
      'Imported 1 note to Trash. 1 open tab closed.',
    )
  })
})

describe('the backup’s settings', () => {
  beforeEach(() => toastStore.getState().clear())
  afterEach(() => act(() => importStore.getState().close()))

  const SETTINGS = 'Also restore settings (theme, fonts, …)'
  const theirs = {
    ...DEFAULT_SETTINGS,
    theme: 'dark' as const,
    editorFont: 'serif' as const,
    notesSort: 'title' as const,
  }
  const backupFile = (notes = [{ ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'brand new' }]) =>
    file('b.json', JSON.stringify(buildBackup(notes, theirs, 1)))

  it('come back too in a browser that still has its first settings (Export, Clear, Import)', async () => {
    const { s, user } = setup()
    await act(() => importFileList([backupFile()]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(within(dialog).getByRole('checkbox', { name: SETTINGS })).toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(s().settings).toEqual(theirs)
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe('Imported 1 note. Settings restored.')
  })

  it('are only offered, not ticked, where settings were changed here', async () => {
    const { s, user } = setup()
    act(() => s().updateSettings({ theme: 'light' }))
    await act(() => importFileList([backupFile()]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(within(dialog).getByRole('checkbox', { name: SETTINGS })).not.toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    expect(s().settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'light' })
  })

  it('aren’t offered when they’re the same as here', async () => {
    setup()
    const same = buildBackup(
      [{ ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'x' }],
      DEFAULT_SETTINGS,
      1,
    )
    await act(() => importFileList([file('b.json', JSON.stringify(same))]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(within(dialog).queryByRole('checkbox', { name: SETTINGS })).toBeNull()
  })

  it('can be all a backup brings back, once its notes are here', async () => {
    const { s, a, user } = setup()
    await act(() => importFileList([backupFile([s().notes[a]])]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(dialog).toHaveTextContent('Every note in this backup is already here.')
    const button = within(dialog).getByRole('button', { name: /^import$/i })
    await user.click(within(dialog).getByRole('checkbox', { name: SETTINGS }))
    expect(button).toBeDisabled()
    await user.click(within(dialog).getByRole('checkbox', { name: SETTINGS }))
    await user.click(button)
    expect(s().settings).toEqual(theirs)
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe('Settings restored.')
  })
})

describe('the Import button', () => {
  beforeEach(() => toastStore.getState().clear())
  afterEach(() => vi.restoreAllMocks())

  /**
   * A backup with a newer copy of the note here, and an import that takes a moment, as with a
   * real database: `finish` lets it end.
   */
  async function slowImport() {
    const { s, a, user } = setup()
    const real = actions.applyImport
    let finish!: () => void
    const wait = new Promise<void>((resolve) => (finish = resolve))
    const run = vi.spyOn(actions, 'applyImport').mockImplementation(async (...args) => {
      await wait
      return real(...args)
    })
    const at = s().notes[a].updatedAt + 1000
    const newer = { ...s().notes[a], content: 'from backup', updatedAt: at }
    const text = JSON.stringify(buildBackup([newer], DEFAULT_SETTINGS, at))
    await act(() => importFileList([file('b.json', text)]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    const button = within(dialog).getByRole('button', { name: /^import$/i })
    return { user, run, button, finish: () => act(async () => finish()) }
  }

  it('imports once, however fast it’s clicked twice', async () => {
    const { user, run, button, finish } = await slowImport()
    await user.dblClick(button)
    await finish()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual(['Imported 1 note.'])
    expect(run).toHaveBeenCalledOnce()
  })

  it('shows it’s working until the import is done', async () => {
    const { user, button, finish } = await slowImport()
    await user.click(button)
    expect(button).toHaveTextContent('Importing…')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    await finish()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('importing with the disk full', () => {
  let db: BlankleafDB
  beforeEach(() => {
    toastStore.getState().clear()
    db = openDb(`import-full-${Math.random()}`)
    registerStorage(db, null)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    registerStorage(null, null)
    db.close()
    await db.delete()
  })

  it('closes once the notes are in, and says their earlier versions couldn’t be kept', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    onTestFinished(() => void process.off('unhandledRejection', unhandled))
    const { s, user } = setup()
    const extra = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'brand new' }
    const versions = [{ noteId: extra.id, at: 3, content: 'an older draft' }]
    const text = JSON.stringify(buildBackup([extra], DEFAULT_SETTINGS, 9, versions))
    await act(() => importFileList([file('b.json', text)]))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    fillDisk()
    await user.click(within(dialog).getByRole('button', { name: /^import$/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(s().notes[extra.id].content).toBe('brand new')
    expect(await listVersions(db, extra.id)).toEqual([])
    expect(toastStore.getState().toasts.at(-1)).toMatchObject({
      msg: 'Imported 1 note. Earlier versions from the backup weren’t kept: this browser’s storage is full.',
      tone: 'warn',
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe('on phones and to screen readers', () => {
  afterEach(() => act(() => importStore.getState().close()))
  const restorable = () => {
    const gone = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'deleted here' }
    const extra = { ...newNoteDraft(5, DEFAULT_SETTINGS), content: 'brand new' }
    return planImport({}, new Set([gone.id]), buildBackup([gone, extra], DEFAULT_SETTINGS, 1))
  }

  it('the summary is what the dialog says it’s about', async () => {
    setup()
    act(() => importStore.getState().show({ fileName: 'a.json', plan: restorable() }))
    const dialog = await screen.findByRole('dialog', { name: /import/i })
    expect(dialog).toHaveAccessibleDescription(/1 new note will be added/)
    act(() => importStore.getState().show({ fileName: 'a.json', encrypted: SEALED }))
    expect(dialog).toHaveAccessibleDescription(/This backup is encrypted/)
    act(() =>
      importStore.getState().show({ fileName: 'a.json', error: 'This file isn’t valid JSON.' }),
    )
    expect(dialog).toHaveAccessibleDescription(/isn’t valid JSON. Nothing was changed./)
  })

  it('a wrong backup password is said with its field, until it’s typed again', async () => {
    const { user } = setup()
    act(() => importStore.getState().show({ fileName: 'a.json', encrypted: SEALED }))
    const field = screen.getByLabelText('Backup password')
    await user.type(field, 'a guess{Enter}')
    await screen.findByRole('alert')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription(/That password isn’t right/)
    await user.type(field, 'x')
    expect(field).toHaveAttribute('aria-invalid', 'false')
    expect(field).not.toHaveAccessibleDescription(/That password isn’t right/)
  })

  it('its buttons, and the box to tick, are 44px tall', async () => {
    setup()
    const tall = (el: HTMLElement) => expect(el.className).toContain('max-sm:min-h-11')
    act(() => importStore.getState().show({ fileName: 'a.json', plan: restorable() }))
    for (const name of ['Cancel', 'Import']) tall(screen.getByRole('button', { name }))
    tall(screen.getByRole('checkbox').closest('label')!)
    act(() => importStore.getState().show({ fileName: 'a.json', encrypted: SEALED }))
    for (const name of ['Cancel', 'Open backup'])
      screen.getAllByRole('button', { name }).forEach(tall)
    act(() => importStore.getState().show({ fileName: 'a.json', error: 'Damaged.' }))
    tall(screen.getByRole('button', { name: 'Close' }))
  })
})

describe('exporting', () => {
  it('exports everything and a single note as downloads', async () => {
    const { s, a } = setup()
    const created: Blob[] = []
    const names: string[] = []
    URL.createObjectURL = vi.fn((b: Blob) => {
      created.push(b)
      return 'blob:x'
    }) as typeof URL.createObjectURL
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download)
    })
    await exportAll(Date.now(), 'plain')
    expect(names[0]).toMatch(/^blankleaf-backup-\d{4}-\d{2}-\d{2}\.json$/)
    const json = JSON.parse(await created[0].text())
    expect(json.notes.map((n: { id: string }) => n.id)).toContain(a)
    exportNote(a)
    expect(names[1]).toBe('existing note.txt')
    expect(s().notes[a]).toBeDefined()
    vi.restoreAllMocks()
  })
})

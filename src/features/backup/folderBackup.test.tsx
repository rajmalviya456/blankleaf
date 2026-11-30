import { act, render, screen, waitFor } from '@testing-library/react'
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
import { openDb, type BlankleafDB } from '../../db/db'
import { saveVersion } from '../../db/versionsRepo'
import { WELCOME_CONTENT } from '../../domain/defaults'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import * as actions from './actions'
import * as backup from './backup'
import { parseBackup } from './backup'
import { __setLockIterations, LOCK_ITERATIONS } from '../lock/lockCrypto'
import { lockNote } from '../lock/lockNote'
import { lockStore } from '../lock/lockStore'
import { decryptBackup, isEncryptedBackup } from './backupCrypto'
import { __forgetBackupKey, removeBackupPassword, setBackupPassword } from './backupKey'
import { backupPasswordStore, type PasswordAnswer } from './backupPasswordStore'
import { FolderBackupRow } from './FolderBackupRow'
import { importStore } from './importStore'
import {
  backupToFolderNow,
  chooseBackupFolder,
  DAILY_COPIES,
  dailyFile,
  folderBackupStore,
  FOLDER_CHANNEL,
  latestFile,
  OLD_LATEST_FILE,
  previousFile,
  resumeFolderBackup,
  SAVE_DELAY_MS,
  SAVE_PAUSE_MS,
  startFolderBackup,
  turnOffFolderBackup,
  type BackupFolder,
  type FolderMemory,
} from './folderBackup'

function fakeFolder(permission: 'granted' | 'prompt' = 'granted') {
  const files = new Map<string, string>()
  // When each file was last written, always later than the one before (files put in by a test
  // are the oldest).
  const modified = new Map<string, number>()
  let clock = 0
  const folder = {
    name: 'Backups',
    permission: permission as string,
    failWith: null as Error | null,
    files,
    queryPermission: vi.fn(async () => folder.permission),
    requestPermission: vi.fn(async (): Promise<string> => (folder.permission = 'granted')),
    getFileHandle: vi.fn(async (name: string, o?: { create?: boolean }) => {
      if (!o?.create && !files.has(name)) throw new DOMException('missing', 'NotFoundError')
      return {
        getFile: async () =>
          new File([files.get(name) ?? ''], name, { lastModified: modified.get(name) ?? 0 }),
        createWritable: async () => {
          if (folder.failWith) throw folder.failWith
          let body = ''
          return {
            write: async (t: string) => void (body = t),
            close: async () => {
              files.set(name, body)
              modified.set(name, (clock = Math.max(clock + 1, Date.now())))
            },
          }
        },
      }
    }),
    removeEntry: vi.fn(async (name: string) => void files.delete(name)),
    keys: async function* () {
      yield* files.keys()
    },
  }
  return folder
}

let db: BlankleafDB
let stop: (() => void) | undefined
let remembered: BackupFolder | null
const mem: FolderMemory = {
  load: async () => remembered,
  save: async (f) => void (remembered = f),
}
const setPicker = (fn?: unknown) =>
  Object.defineProperty(window, 'showDirectoryPicker', {
    configurable: true,
    writable: true,
    value: fn,
  })

let autoAnswer: PasswordAnswer | null = 'plain'
let unsubscribeAsk: () => void = () => {}
beforeEach(() => {
  db = openDb(`folder-${Math.random()}`)
  registerStorage(db, null)
  remembered = null
  autoAnswer = 'plain'
  unsubscribeAsk = backupPasswordStore.subscribe((st) => {
    if (st.asking && autoAnswer) queueMicrotask(() => st.answer(autoAnswer!))
  })
})
afterEach(async () => {
  unsubscribeAsk()
  __forgetBackupKey()
  stop?.()
  setPicker(undefined)
  act(() => toastStore.setState({ toasts: [] }))
  registerStorage(null, null)
  db.close()
  await db.delete()
})

async function setup(folder = fakeFolder()) {
  setPicker(vi.fn(async () => folder))
  const store = initStore(createAppStore())
  store.getState().newNote({ content: 'my important note' })
  stop = await startFolderBackup(store, db, mem)
  return { store, s: () => store.getState(), folder }
}

describe('automatic backup to a folder', () => {
  it('saves a restorable backup as soon as a folder is chosen', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    expect(folderBackupStore.getState()).toMatchObject({ status: 'on', folderName: 'Backups' })
    const saved = parseBackup(folder.files.get(latestFile())!)
    expect(saved.notes.map((n) => n.content)).toContain('my important note')
    expect(latestFile()).toMatch(/^blankleaf-backup-latest-[a-z0-9]+\.json$/)
    expect(
      [...folder.files.keys()].some((n) =>
        /^blankleaf-auto-[a-z0-9]+-\d{4}-\d\d-\d\d\.json$/.test(n),
      ),
    ).toBe(true)
  })

  it('saves again shortly after a note changes', async () => {
    const folder = fakeFolder()
    setPicker(vi.fn(async () => folder))
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'first' })
    stop = await startFolderBackup(store, db, mem, 20)
    await chooseBackupFolder()
    store.getState().newNote({ content: 'written later' })
    expect(folder.files.get(latestFile())).not.toContain('written later')
    await waitFor(() => expect(folder.files.get(latestFile())).toContain('written later'))
  })

  // Making a big backup holds the page up for a moment: never in the middle of typing.
  it('waits for a pause in typing to save, and still saves while typing goes on and on', async () => {
    const { folder, s } = await setup()
    await chooseBackupFolder()
    const id = s().session.activeTabId!
    const saves = vi.spyOn(actions, 'buildBackupFile')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      /** A key every half second, for `ms`. */
      const type = async (ms: number) => {
        for (let t = 0; t < ms; t += 500) {
          s().updateContent(id, `typed at ${Date.now()}`)
          await vi.advanceTimersByTimeAsync(500)
        }
      }
      await type(SAVE_DELAY_MS + 10_000)
      expect(saves).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(SAVE_PAUSE_MS)
      expect(saves).toHaveBeenCalledOnce()
      // Ten minutes without a pause: saved every few minutes all the same.
      await type(10 * 60_000)
      expect(saves.mock.calls.length).toBeGreaterThanOrEqual(3)
    } finally {
      vi.useRealTimers()
      saves.mockRestore()
    }
    await backupToFolderNow()
    expect(folder.files.get(latestFile())).toContain(s().notes[id].content)
  })

  it(`keeps only its newest ${DAILY_COPIES} automatic copies, and leaves your own files and other browsers’ alone`, async () => {
    const { folder } = await setup()
    const january = (d: number) => new Date(2026, 0, d).getTime()
    for (let d = 1; d <= DAILY_COPIES + 3; d++) {
      folder.files.set(dailyFile(january(d)), '{}')
      folder.files.set(`blankleaf-auto-0th3r1d-2026-01-${String(d).padStart(2, '0')}.json`, '{}')
    }
    folder.files.set('blankleaf-auto-2026-01-01.json', 'from before each browser had its own')
    folder.files.set('blankleaf-backup-2026-01-01.json', 'exported by hand')
    folder.files.set('my-own-file.txt', 'not ours')
    await chooseBackupFolder()
    // This browser's copies all start like today's: blankleaf-auto-<its id>-
    const mine = dailyFile(Date.now()).replace(/\d{4}-\d\d-\d\d\.json$/, '')
    expect([...folder.files.keys()].filter((n) => n.startsWith(mine))).toHaveLength(DAILY_COPIES)
    expect(folder.files.has(dailyFile(january(1)))).toBe(false)
    expect(folder.files.has('blankleaf-auto-0th3r1d-2026-01-01.json')).toBe(true)
    expect(folder.files.has('blankleaf-auto-2026-01-01.json')).toBe(true)
    expect(folder.files.get('blankleaf-backup-2026-01-01.json')).toBe('exported by hand')
    expect(folder.files.get('my-own-file.txt')).toBe('not ours')
  })

  it('a fresh browser showing only the Welcome note can’t overwrite an old backup', async () => {
    const folder = fakeFolder()
    folder.files.set(OLD_LATEST_FILE, 'the good backup')
    setPicker(vi.fn(async () => folder))
    const store = initStore(createAppStore())
    store.getState().newNote({ title: 'Welcome', content: WELCOME_CONTENT })
    stop = await startFolderBackup(store, db, mem)
    await chooseBackupFolder()
    expect(folder.files.get(OLD_LATEST_FILE)).toBe('the good backup')
    const offer = toastStore.getState().toasts.at(-1)!
    expect(offer.msg).toMatch(/already has a backup/)
    expect(offer.action?.label).toBe('Restore')
  })

  it('typing after the restore offer still keeps the old backup, and Restore still has it', async () => {
    const folder = fakeFolder()
    folder.files.set(OLD_LATEST_FILE, 'the good backup')
    setPicker(vi.fn(async () => folder))
    const store = initStore(createAppStore())
    stop = await startFolderBackup(store, db, mem)
    await chooseBackupFolder()
    const id = store.getState().newNote()
    store.getState().updateContent(id, 'a new thought')
    await backupToFolderNow()
    expect(folder.files.get(OLD_LATEST_FILE)).toBe('the good backup')
    expect(folder.files.get(latestFile())).toContain('a new thought')
  })

  it('keeps the folder’s old backup when real notes take over', async () => {
    const { folder } = await setup()
    folder.files.set(OLD_LATEST_FILE, 'the older backup')
    await chooseBackupFolder()
    expect(folder.files.get(OLD_LATEST_FILE)).toBe('the older backup')
    expect(folder.files.get(latestFile())).toContain('my important note')
  })

  it('never replaces a good backup with an empty app', async () => {
    const folder = fakeFolder()
    folder.files.set(OLD_LATEST_FILE, 'the good backup')
    setPicker(vi.fn(async () => folder))
    initStore(createAppStore())
    stop = await startFolderBackup(initStore(createAppStore()), db, mem)
    await chooseBackupFolder()
    expect(folder.files.get(OLD_LATEST_FILE)).toBe('the good backup')
  })

  it('never writes a locked note’s text', async () => {
    const { s, folder } = await setup()
    const locked = {
      v: 1,
      salt: 'AA==',
      iv: 'AA==',
      data: 'AA==',
      iterations: 1000,
      origin: 'x',
    } as const
    s().newNote({ title: 'Locked note', content: '', locked })
    await chooseBackupFolder()
    expect(
      parseBackup(folder.files.get(latestFile())!).notes.find((n) => n.locked)?.locked,
    ).toEqual(locked)
  })

  it('remembers the folder after a restart', async () => {
    const folder = fakeFolder()
    remembered = folder as unknown as BackupFolder
    await setup(folder)
    expect(folderBackupStore.getState()).toMatchObject({ status: 'on', folderName: 'Backups' })
  })

  it('asks again after a restart when the browser needs permission', async () => {
    const folder = fakeFolder('prompt')
    remembered = folder as unknown as BackupFolder
    await setup(folder)
    expect(folderBackupStore.getState().status).toBe('paused')
    expect(toastStore.getState().toasts.at(-1)?.action?.label).toBe('Resume')
    await resumeFolderBackup()
    expect(folderBackupStore.getState().status).toBe('on')
    expect(folder.files.has(latestFile())).toBe(true)
  })

  it('says it’s paused once at a time, and takes that away once it’s on again', async () => {
    const folder = fakeFolder('prompt')
    remembered = folder as unknown as BackupFolder
    await setup(folder)
    const paused = () =>
      toastStore.getState().toasts.filter((t) => /paused until you allow it/.test(t.msg))
    const first = paused()[0]
    expect(first).toBeDefined()
    // Another window changed the folder: looked at again, and still paused.
    act(() => {
      new BroadcastChannel(FOLDER_CHANNEL).postMessage('changed')
    })
    await waitFor(() => expect(paused().at(-1)).not.toBe(first))
    expect(paused()).toHaveLength(1)
    await resumeFolderBackup()
    expect(folderBackupStore.getState().status).toBe('on')
    expect(paused()).toEqual([])
  })

  it('pauses and says so if the folder disappears', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    folder.failWith = new DOMException('gone', 'NotFoundError')
    await backupToFolderNow()
    expect(folderBackupStore.getState().status).toBe('paused')
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/moved or deleted/)
  })

  it('choosing again after the folder disappears opens the picker', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    folder.failWith = new DOMException('gone', 'NotFoundError')
    await backupToFolderNow()
    const replacement = fakeFolder()
    const pick = vi.fn(async () => replacement)
    setPicker(pick)
    await resumeFolderBackup()
    expect(pick).toHaveBeenCalledOnce()
    expect(folderBackupStore.getState().status).toBe('on')
    expect(replacement.files.has(latestFile())).toBe(true)
  })

  it('tries again by itself after a failed save', async () => {
    const folder = fakeFolder()
    setPicker(vi.fn(async () => folder))
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'keep me' })
    stop = await startFolderBackup(store, db, mem, 20)
    await chooseBackupFolder()
    folder.failWith = new Error('disk busy')
    folder.files.clear()
    await backupToFolderNow()
    folder.failWith = null
    await waitFor(() => expect(folder.files.has(latestFile())).toBe(true))
  })

  it('turning it off in one window stops the others', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    remembered = null
    act(() => {
      new BroadcastChannel(FOLDER_CHANNEL).postMessage('changed')
    })
    await waitFor(() => expect(folderBackupStore.getState().status).toBe('off'))
    folder.files.clear()
    await backupToFolderNow()
    expect(folder.files.size).toBe(0)
  })

  it('closing the folder picker changes nothing', async () => {
    await setup()
    setPicker(vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')))
    await chooseBackupFolder()
    expect(folderBackupStore.getState().status).toBe('off')
  })

  it('can be turned off, and forgets the folder', async () => {
    await setup()
    await chooseBackupFolder()
    await turnOffFolderBackup()
    expect(folderBackupStore.getState().status).toBe('off')
    expect(remembered).toBeNull()
  })

  it('a backup written to the folder counts as saved, even with browser storage full', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => quiet.mockRestore())
    const { folder } = await setup()
    await chooseBackupFolder()
    // Only when it was made can't be kept with the notes.
    fillDisk()
    folder.files.clear()
    const before = Date.now()
    expect(await backupToFolderNow()).toBe('saved')
    expect(folder.files.has(latestFile())).toBe(true)
    expect(folderBackupStore.getState().savedAt).toBeGreaterThanOrEqual(before)
    const said = toastStore.getState().toasts.map((t) => t.msg)
    expect(said.filter((m) => /couldn’t save/.test(m))).toEqual([])
  })

  it('says it couldn’t save once, not at every try, until a save works again', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => quiet.mockRestore())
    const { folder } = await setup()
    await chooseBackupFolder()
    const failures = () =>
      toastStore.getState().toasts.filter((t) => /couldn’t save\. It will try again/.test(t.msg))
    folder.failWith = new Error('disk busy')
    for (let i = 0; i < 3; i++) expect(await backupToFolderNow()).toBe('failed')
    expect(failures()).toHaveLength(1)
    folder.failWith = null
    expect(await backupToFolderNow()).toBe('saved')
    folder.failWith = new Error('disk busy')
    await backupToFolderNow()
    expect(failures()).toHaveLength(2)
  })
})

describe('the setting', () => {
  it('explains when the browser can’t do it', async () => {
    const store = initStore(createAppStore())
    stop = await startFolderBackup(store, db, mem)
    render(<FolderBackupRow />)
    expect(
      screen.getByText(
        'Your browser doesn’t support automatic backup to a folder. Back up now and then instead.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('turns on from the button', async () => {
    await setup()
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Choose folder…' }))
    expect(await screen.findByText(/Saving to “Backups”/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeInTheDocument()
  })

  const result = () => screen.getByRole('status')
  const CANT_WRITE = 'Blankleaf can’t write to that folder — choose it again.'

  it('Back up now says it saved, and where', async () => {
    await setup()
    await chooseBackupFolder()
    render(<FolderBackupRow />)
    expect(result()).toHaveTextContent('')
    await userEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(result()).toHaveTextContent('Saved to “Backups”.'))
  })

  it('Back up now with nothing written yet says there’s nothing new to save', async () => {
    const folder = fakeFolder()
    remembered = folder as unknown as BackupFolder
    const store = initStore(createAppStore())
    store.getState().newNote({ title: 'Welcome', content: WELCOME_CONTENT })
    setPicker(vi.fn(async () => folder))
    stop = await startFolderBackup(store, db, mem)
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(result()).toHaveTextContent('Nothing new to save.'))
    expect(folder.files.size).toBe(0)
  })

  it('a Welcome note with only its boxes ticked is still nothing new to save', async () => {
    const folder = fakeFolder()
    remembered = folder as unknown as BackupFolder
    const store = initStore(createAppStore())
    // The tour's first step: "Write something" ticked in the preview.
    store.getState().newNote({ title: 'Welcome', content: WELCOME_CONTENT.replace('[ ]', '[x]') })
    setPicker(vi.fn(async () => folder))
    stop = await startFolderBackup(store, db, mem)
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(result()).toHaveTextContent('Nothing new to save.'))
    expect(folder.files.size).toBe(0)
  })

  it('Back up now to a folder that’s gone says Blankleaf can’t write there', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    render(<FolderBackupRow />)
    folder.failWith = new DOMException('gone', 'NotFoundError')
    await userEvent.click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(result()).toHaveTextContent(CANT_WRITE))
    expect(screen.getByRole('button', { name: 'Choose folder…' })).toHaveFocus()
  })

  it('a refused Resume says so, and the button chooses the folder again', async () => {
    const folder = fakeFolder('prompt')
    remembered = folder as unknown as BackupFolder
    await setup(folder)
    folder.requestPermission.mockResolvedValueOnce('denied')
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(result()).toHaveTextContent(CANT_WRITE))
    const choose = screen.getByRole('button', { name: 'Choose folder…' })
    expect(choose).toHaveFocus()
    await userEvent.click(choose)
    await waitFor(() => expect(folderBackupStore.getState().status).toBe('on'))
    expect(result()).toHaveTextContent('')
    expect(folder.files.has(latestFile())).toBe(true)
  })

  it('a refused Resume from the toast says so there too', async () => {
    const folder = fakeFolder('prompt')
    remembered = folder as unknown as BackupFolder
    await setup(folder)
    folder.requestPermission.mockResolvedValueOnce('denied')
    toastStore.getState().toasts.at(-1)!.action!.run()
    await waitFor(() => expect(toastStore.getState().toasts.at(-1)?.msg).toBe(CANT_WRITE))
    expect(toastStore.getState().toasts.at(-1)?.action?.label).toBe('Choose folder')
  })

  it('Turn off leaves focus on the button that takes the row’s place', async () => {
    await setup()
    await chooseBackupFolder()
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    const choose = await screen.findByRole('button', { name: 'Choose folder…' })
    expect(choose).toHaveFocus()
  })

  it('says when it last saved, in words', async () => {
    await setup()
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Choose folder…' }))
    expect(await screen.findByText(/ Last saved just now\.$/)).toBeInTheDocument()
    // Five and a half: the row's clock is read once a minute, so it can be a moment behind.
    act(() => folderBackupStore.setState({ savedAt: Date.now() - 5.5 * 60_000 }))
    expect(screen.getByText(/ Last saved 5 minutes ago\.$/)).toBeInTheDocument()
    act(() => folderBackupStore.setState({ savedAt: Date.now() - 2.5 * 86_400_000 }))
    expect(screen.getByText(/ Last saved 2 days ago\.$/)).toBeInTheDocument()
    act(() => folderBackupStore.setState({ savedAt: Date.now() - 10 * 86_400_000 }))
    expect(
      screen.getByText(/ Last saved on [A-Z][a-z]{2} \d{1,2}(, \d{4})?\.$/),
    ).toBeInTheDocument()
  })

  it('says so when a backup too big to restore with every version leaves out the oldest', async () => {
    const { s, folder } = await setup()
    const id = Object.keys(s().notes)[0]
    for (const at of [100, 200, 300])
      await saveVersion(db, id, `draft ${at} `.repeat(40), at, { force: true })
    // Room for the newest version only, as if they were huge.
    const real = backup.backupText
    onTestFinished(() => void vi.restoreAllMocks())
    vi.spyOn(backup, 'backupText').mockImplementation((notes, settings, now, versions) => {
      const newest = versions.filter((v) => v.at === 300)
      const room = new Blob([real(notes, settings, now, newest, Infinity).text]).size
      return real(notes, settings, now, versions, room)
    })
    render(<FolderBackupRow />)
    await userEvent.click(screen.getByRole('button', { name: 'Choose folder…' }))
    expect(
      await screen.findByText(
        / Last saved just now, without the 2 oldest versions, so it stays small enough to restore\.$/,
      ),
    ).toBeInTheDocument()
    expect(parseBackup(folder.files.get(latestFile())!).versions?.map((v) => v.at)).toEqual([300])
  })
})

describe('encrypted automatic backups', () => {
  beforeAll(() => __setLockIterations(1000))
  afterAll(() => __setLockIterations(LOCK_ITERATIONS))

  it('with a backup password, every file in the folder is encrypted', async () => {
    const { folder } = await setup()
    await setBackupPassword('pw')
    await chooseBackupFolder()
    const names = [...folder.files.keys()]
    expect(names.length).toBeGreaterThanOrEqual(2)
    for (const name of names) {
      const text = folder.files.get(name)!
      expect(isEncryptedBackup(text)).toBe(true)
      expect(text).not.toContain('important')
    }
    expect(await decryptBackup(folder.files.get(latestFile())!, 'pw')).toContain(
      'my important note',
    )
  })

  it('choosing a folder without a password asks for one; Cancel leaves backup off', async () => {
    const { folder } = await setup()
    autoAnswer = 'cancel'
    await chooseBackupFolder()
    expect(folderBackupStore.getState().status).toBe('off')
    expect(folder.files.size).toBe(0)
  })

  it('setting a password later re-encrypts the saved backups; removing it undoes that', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    folder.files.set('blankleaf-backup-2026-01-01.json', 'exported by hand')
    expect(isEncryptedBackup(folder.files.get(latestFile())!)).toBe(false)
    await setBackupPassword('pw')
    await waitFor(() => expect(isEncryptedBackup(folder.files.get(latestFile())!)).toBe(true))
    for (const [name, text] of folder.files)
      if (name.startsWith('blankleaf-auto-')) expect(isEncryptedBackup(text)).toBe(true)
    expect(folder.files.get('blankleaf-backup-2026-01-01.json')).toBe('exported by hand')
    await removeBackupPassword()
    await waitFor(() => expect(isEncryptedBackup(folder.files.get(latestFile())!)).toBe(false))
    expect(parseBackup(folder.files.get(latestFile())!).notes.length).toBeGreaterThan(0)
  })

  it('a save already running when the password is set never leaves a readable file', async () => {
    const { folder, store } = await setup()
    await chooseBackupFolder()
    store.getState().newNote({ content: 'typed just now' })
    const saving = backupToFolderNow()
    const setting = setBackupPassword('pw')
    await Promise.all([saving, setting])
    await backupToFolderNow()
    for (const [name, text] of folder.files) expect(isEncryptedBackup(text), name).toBe(true)
  })

  it('backups saved while paused, or already in the chosen folder, get encrypted too', async () => {
    const folder = fakeFolder()
    folder.files.set(
      OLD_LATEST_FILE,
      '{"app":"blankleaf","schemaVersion":1,"notes":[],"x":"older"}',
    )
    folder.files.set(
      'blankleaf-auto-2026-01-01.json',
      '{"app":"blankleaf","schemaVersion":1,"notes":[]}',
    )
    folder.files.set('blankleaf-backup-2026-01-01.json', 'exported by hand')
    await setup(folder)
    await setBackupPassword('pw')
    await chooseBackupFolder()
    for (const [name, text] of folder.files)
      if (name !== 'blankleaf-backup-2026-01-01.json')
        expect(isEncryptedBackup(text), name).toBe(true)
    expect(folder.files.get('blankleaf-backup-2026-01-01.json')).toBe('exported by hand')
  })

  it('says so if some backups in the folder couldn’t be re-encrypted', async () => {
    const { folder } = await setup()
    await chooseBackupFolder()
    folder.failWith = new DOMException('busy', 'NoModificationAllowedError')
    await setBackupPassword('pw')
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/couldn’t be re-encrypted/)
  })
})

describe('locking a note', () => {
  beforeAll(() => __setLockIterations(1000))
  afterAll(() => __setLockIterations(LOCK_ITERATIONS))

  const DAY = 86_400_000

  /** A note with a secret and an earlier version, in the folder's backups from two days ago on. */
  async function secretInBackups() {
    const ctx = await setup()
    const id = ctx.s().newNote({ content: 'my bank pin is 4921' })
    await saveVersion(db, id, 'my old bank pin', 5)
    await chooseBackupFolder()
    // Chosen again: what the folder already had is kept aside as the previous backup.
    await turnOffFolderBackup()
    await chooseBackupFolder()
    await backupToFolderNow(Date.now() - 2 * DAY)
    return { ...ctx, id }
  }

  async function lock(id: string) {
    lockStore.getState().open(id)
    await lockNote(id, 'correct horse')
    lockStore.getState().close()
  }

  it('takes its text and earlier versions out of every automatic backup, older days’ too', async () => {
    const { folder, id } = await secretInBackups()
    expect(folder.files.get(previousFile())).toContain('bank')
    expect(folder.files.get(dailyFile(Date.now() - 2 * DAY))).toContain('my old bank pin')
    await lock(id)
    await backupToFolderNow(Date.now())
    for (const [name, text] of folder.files) expect(text, name).not.toContain('bank')
    // The older copies still have the note, locked, so restoring one doesn't lose it.
    const older = parseBackup(folder.files.get(dailyFile(Date.now() - 2 * DAY))!)
    expect(older.notes.find((n) => n.id === id)?.locked).toBeDefined()
  })

  it('does it as the note locks, not half a minute later', async () => {
    const { folder, id } = await secretInBackups()
    await lock(id)
    await waitFor(() => {
      for (const [name, text] of folder.files) expect(text, name).not.toContain('bank')
    })
  })

  it('does the same in encrypted backups', async () => {
    await setBackupPassword('pw')
    const { folder, id } = await secretInBackups()
    await lock(id)
    await backupToFolderNow(Date.now())
    for (const [name, text] of folder.files)
      expect(await decryptBackup(text, 'pw'), name).not.toContain('bank')
  })
})

describe('two browsers backing up to one folder', () => {
  /** A browser of its own (a laptop, a desktop): its notes, database and remembered folder. */
  async function browser(...notes: string[]) {
    const own = openDb(`folder-${Math.random()}`)
    let remembers: BackupFolder | null = null
    const memory: FolderMemory = {
      load: async () => remembers,
      save: async (f) => void (remembers = f),
    }
    const store = createAppStore()
    for (const content of notes) store.getState().newNote({ content })
    const open = async () => {
      stop?.()
      initStore(store)
      registerStorage(own, null)
      stop = await startFolderBackup(store, own, memory)
    }
    await open()
    return { store, open, close: () => own.delete() }
  }

  it('neither erases the other’s notes, and a new browser is offered the newest backup', async () => {
    // One synced folder (Dropbox, OneDrive), chosen in Chrome on a laptop and on a desktop.
    const synced = fakeFolder()
    setPicker(vi.fn(async () => synced))
    const laptop = await browser('written on the laptop')
    await chooseBackupFolder()
    const desktop = await browser('written on the desktop')
    await chooseBackupFolder()
    await laptop.open()
    laptop.store.getState().newNote({ content: 'later, on the laptop' })
    await backupToFolderNow()
    const everything = [...synced.files.values()].join('\n')
    expect(everything).toContain('written on the desktop')
    expect(everything).toContain('later, on the laptop')

    // A new browser (or one whose data was cleared) is offered the newest: the laptop's.
    const fresh = await browser()
    await chooseBackupFolder()
    const offer = toastStore.getState().toasts.at(-1)!
    expect(offer.msg).toMatch(/already has a backup/)
    offer.action!.run()
    await waitFor(() => expect(importStore.getState().plan).not.toBeNull())
    const offered = importStore.getState().plan!.add.map((n) => n.content)
    expect(offered).toContain('later, on the laptop')
    expect(offered).not.toContain('written on the desktop')
    importStore.getState().close()
    for (const b of [laptop, desktop, fresh]) await b.close()
  })
})

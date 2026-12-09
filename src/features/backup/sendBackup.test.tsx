import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import { openDb, type BlankleafDB } from '../../db/db'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { __setLockIterations, LOCK_ITERATIONS } from '../lock/lockCrypto'
import { canSendFiles, sendBackup } from './actions'
import { decryptBackup, isEncryptedBackup } from './backupCrypto'
import { __forgetBackupKey, setBackupPassword } from './backupKey'
import { backupPasswordStore } from './backupPasswordStore'
import { getLastBackupAt, initMeta } from './meta'
import { SCHEMA_VERSION } from '../../db/db'

const PASSWORD = 'correct horse'
beforeAll(() => __setLockIterations(1000))
afterAll(() => __setLockIterations(LOCK_ITERATIONS))

type Share = (data: { files?: File[]; title?: string }) => Promise<void>
let db: BlankleafDB
let shared: File[]
let share: ReturnType<typeof vi.fn<Share>>

function allowSharing(how: Share = async ({ files }) => void shared.push(...(files ?? []))) {
  share = vi.fn<Share>(how)
  Object.assign(navigator, {
    share,
    canShare: (d: { files?: File[] }) => Boolean(d.files?.length),
  })
}

beforeEach(() => {
  db = openDb(`send-${Math.random()}`)
  registerStorage(db, null)
  shared = []
  allowSharing()
  initMeta({ schemaVersion: SCHEMA_VERSION, lastBackupAt: null, welcomeShown: true })
})
afterEach(async () => {
  vi.restoreAllMocks()
  act(() => {
    backupPasswordStore.getState().answer('cancel')
    toastStore.getState().clear()
  })
  __forgetBackupKey()
  delete (navigator as { share?: unknown }).share
  delete (navigator as { canShare?: unknown }).canShare
  registerStorage(null, null)
  db.close()
  await db.delete()
})

function setup(content = 'my secret plan') {
  const store = initStore(createAppStore())
  render(<App />)
  store.getState().newNote({ content })
  return { store, user: userEvent.setup() }
}

const toasts = () => toastStore.getState().toasts

describe('sending a backup to another device', () => {
  it('knows whether this browser can share files', () => {
    expect(canSendFiles()).toBe(true)
    delete (navigator as { canShare?: unknown }).canShare
    expect(canSendFiles()).toBe(false)
  })

  it('hands the encrypted backup file to the share sheet', async () => {
    setup()
    await act(() => setBackupPassword(PASSWORD))
    await act(() => sendBackup(1_800_000_000_000))
    expect(shared).toHaveLength(1)
    expect(shared[0].name).toMatch(/^blankleaf-backup-.*\.json$/)
    expect(shared[0].type).toBe('application/json')
    const text = await shared[0].text()
    expect(isEncryptedBackup(text)).toBe(true)
    expect(await decryptBackup(text, PASSWORD)).toContain('my secret plan')
    expect(getLastBackupAt()).toBe(1_800_000_000_000)
    expect(toasts().at(-1)?.msg).toMatch(/^Encrypted backup sent \(1 note\)/)
  })

  it('asks for a backup password first when there is none', async () => {
    const { user } = setup()
    void sendBackup()
    const d = await screen.findByRole('dialog', { name: 'Protect your backups with a password' })
    await user.type(within(d).getByLabelText('Backup password'), PASSWORD)
    await user.type(within(d).getByLabelText('Repeat password'), PASSWORD)
    await user.click(within(d).getByRole('button', { name: 'Back up with password' }))
    await waitFor(() => expect(shared).toHaveLength(1))
    expect(isEncryptedBackup(await shared[0].text())).toBe(true)
  })

  it('a cancelled share is not a backup', async () => {
    setup()
    await act(() => setBackupPassword(PASSWORD))
    allowSharing(() => Promise.reject(new DOMException('Share canceled', 'AbortError')))
    await act(() => sendBackup())
    expect(getLastBackupAt()).toBeNull()
    expect(toasts()).toHaveLength(0)
  })

  it('when the share sheet is refused for lack of a click, offers Send with the file ready', async () => {
    setup()
    await act(() => setBackupPassword(PASSWORD))
    allowSharing(() => Promise.reject(new DOMException('No user activation', 'NotAllowedError')))
    await act(() => sendBackup())
    const offer = toasts().at(-1)
    expect(offer?.action?.label).toBe('Send')
    expect(getLastBackupAt()).toBeNull()
    allowSharing()
    await act(async () => offer!.action!.run())
    await waitFor(() => expect(shared).toHaveLength(1))
    expect(isEncryptedBackup(await shared[0].text())).toBe(true)
    expect(getLastBackupAt()).not.toBeNull()
  })

  it('a share that fails for another reason says so', async () => {
    setup()
    await act(() => setBackupPassword(PASSWORD))
    allowSharing(() => Promise.reject(new TypeError('boom')))
    await act(() => sendBackup())
    expect(toasts().at(-1)?.tone).toBe('warn')
    expect(toasts().at(-1)?.msg).toMatch(/Couldn’t send the backup/)
  })
})

describe('the Send button in Settings', () => {
  async function openData(store: ReturnType<typeof setup>['store']) {
    act(() => store.getState().setUi({ settingsOpen: true }))
    return screen.findByRole('button', { name: 'Back up…' })
  }

  it('shows next to Back up… where files can be shared', async () => {
    const { store } = setup()
    await openData(store)
    expect(screen.getByRole('button', { name: 'Send…' })).toHaveAccessibleDescription(
      /Moving to a new browser/,
    )
  })

  it('is left out where files can’t be shared', async () => {
    delete (navigator as { canShare?: unknown }).canShare
    const { store } = setup()
    await openData(store)
    expect(screen.queryByRole('button', { name: 'Send…' })).toBeNull()
  })
})

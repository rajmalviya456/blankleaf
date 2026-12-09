import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../app/App'
import { openDb, type BlankleafDB } from '../../db/db'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { __setLockIterations, LOCK_ITERATIONS } from '../lock/lockCrypto'
import { __forgetBackupKey, backupKeyStore } from './backupKey'
import { backupPasswordStore } from './backupPasswordStore'

const PASSWORD = 'correct horse'
const NAME = 'Protect your backups with a password'
beforeAll(() => __setLockIterations(1000))
afterAll(() => __setLockIterations(LOCK_ITERATIONS))

let db: BlankleafDB
let saved: number
beforeEach(() => {
  db = openDb(`pw-settings-${Math.random()}`)
  registerStorage(db, null)
  saved = 0
  URL.createObjectURL = vi.fn(() => 'blob:x') as typeof URL.createObjectURL
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => void saved++)
})
afterEach(async () => {
  vi.restoreAllMocks()
  act(() => {
    backupPasswordStore.getState().answer('cancel')
    toastStore.getState().clear()
  })
  __forgetBackupKey()
  registerStorage(null, null)
  db.close()
  await db.delete()
})

async function openSettings() {
  const store = initStore(createAppStore())
  store.getState().newNote({ content: 'my secret plan' })
  render(<App />)
  act(() => store.getState().setUi({ settingsOpen: true }))
  const settings = await screen.findByRole('dialog', { name: /settings/i })
  return { store, settings, user: userEvent.setup() }
}

describe('the backup password, asked from Settings', () => {
  it('opens inside Settings, under the Back up row, not as a second window', async () => {
    const { settings, user } = await openSettings()
    await user.click(within(settings).getByRole('button', { name: 'Back up…' }))
    const form = await within(settings).findByRole('group', { name: NAME })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(form).getByLabelText('Backup password')).toHaveFocus()
    const row = within(settings).getByRole('button', { name: 'Back up…' })
    expect(row.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      form.compareDocumentPosition(
        within(settings).getByRole('button', { name: 'Set password…' }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('backs up once a password is set there', async () => {
    const { settings, user } = await openSettings()
    await user.click(within(settings).getByRole('button', { name: 'Back up…' }))
    const form = await within(settings).findByRole('group', { name: NAME })
    await user.type(within(form).getByLabelText('Backup password'), PASSWORD)
    await user.type(within(form).getByLabelText('Repeat password'), PASSWORD)
    await user.click(within(form).getByRole('button', { name: 'Back up with password' }))
    await waitFor(() => expect(saved).toBe(1))
    expect(backupKeyStore.getState().hasPassword).toBe(true)
    expect(within(settings).queryByRole('group', { name: NAME })).toBeNull()
  })

  it('Escape closes it and leaves Settings open, with focus back on the button', async () => {
    const { settings, user } = await openSettings()
    const button = within(settings).getByRole('button', { name: 'Back up…' })
    await user.click(button)
    await within(settings).findByRole('group', { name: NAME })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(within(settings).queryByRole('group', { name: NAME })).toBeNull())
    expect(screen.getByRole('dialog', { name: /settings/i })).toBeInTheDocument()
    expect(button).toHaveFocus()
    expect(saved).toBe(0)
  })

  it('Set password… opens it under the Backup password row', async () => {
    const { settings, user } = await openSettings()
    const set = within(settings).getByRole('button', { name: 'Set password…' })
    await user.click(set)
    const form = await within(settings).findByRole('group', { name: NAME })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(set.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(form).queryByRole('button', { name: 'Back up without a password' })).toBeNull()
  })
})

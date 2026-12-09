import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { openDb, type BlankleafDB } from '../../db/db'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, getStore, initStore } from '../../store/store'
import { __setLockIterations, LOCK_ITERATIONS } from '../lock/lockCrypto'
import { __forgetBackupKey, getBackupKey, setBackupPassword } from './backupKey'

beforeAll(() => __setLockIterations(1000))
afterAll(() => __setLockIterations(LOCK_ITERATIONS))
let db: BlankleafDB
beforeEach(() => {
  db = openDb(`bpr-${Math.random()}`)
  registerStorage(db, null)
})
afterEach(async () => {
  __forgetBackupKey()
  registerStorage(null, null)
  db.close()
  await db.delete()
})

async function openSettings() {
  const store = initStore(createAppStore())
  store.getState().newNote({ content: 'x' })
  render(<App />)
  act(() => store.getState().setUi({ settingsOpen: true }))
  return within(await screen.findByRole('dialog', { name: 'Settings' }))
}

describe('Settings › Backup password', () => {
  it('says backups aren’t encrypted, and sets a password', async () => {
    const user = userEvent.setup()
    const settings = await openSettings()
    expect(await settings.findByText(/Backups aren’t encrypted/)).toBeInTheDocument()
    await user.click(settings.getByRole('button', { name: 'Set password…' }))
    const d = await settings.findByRole('group', { name: 'Protect your backups with a password' })
    await user.type(within(d).getByLabelText('Backup password'), 'tulip river 42')
    await user.type(within(d).getByLabelText('Repeat password'), 'tulip river 42{Enter}')
    expect(await settings.findByText(/Backups are encrypted/)).toBeInTheDocument()
    expect(await getBackupKey()).not.toBeNull()
  })

  it('removes the password after asking', async () => {
    await setBackupPassword('pw')
    const user = userEvent.setup()
    const settings = await openSettings()
    await user.click(await settings.findByRole('button', { name: 'Remove' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Stop encrypting backups?' })
    await user.click(within(confirm).getByRole('button', { name: 'Stop encrypting' }))
    await waitFor(async () => expect(await getBackupKey()).toBeNull())
    expect(await settings.findByText(/Backups aren’t encrypted/)).toBeInTheDocument()
  })
})

describe('Settings › Backup password, focus', () => {
  // A mouse or trackpad (`(any-pointer: fine)`): where focus has nowhere to go back to, the
  // note would take it.
  let restore: () => void
  beforeEach(() => {
    const media = stubMedia({ phone: false })
    const stubbed = window.matchMedia
    window.matchMedia = ((q: string) =>
      q === '(any-pointer: fine)'
        ? ({ matches: true, media: q } as MediaQueryList)
        : stubbed(q)) as typeof window.matchMedia
    restore = () => media.restore()
  })
  afterEach(() => restore())

  const settled = () => act(() => new Promise((r) => setTimeout(r, 20)))
  const settingsDialog = () => screen.getByRole('dialog', { name: 'Settings' })
  const noteTexts = () => Object.values(getStore().getState().notes).map((n) => n.content)

  it('after Set password…, focus is on Change…, in Settings, and typing never reaches the note', async () => {
    const user = userEvent.setup()
    const settings = await openSettings()
    await user.click(await settings.findByRole('button', { name: 'Set password…' }))
    const d = await settings.findByRole('group', { name: 'Protect your backups with a password' })
    await user.type(within(d).getByLabelText('Backup password'), 'tulip river 42')
    await user.type(within(d).getByLabelText('Repeat password'), 'tulip river 42{Enter}')
    await waitFor(() => expect(d).not.toBeInTheDocument())
    await settled()
    expect(settingsDialog()).toContainElement(document.activeElement as HTMLElement)
    expect(settings.getByRole('button', { name: 'Change…' })).toHaveFocus()
    await user.keyboard('typed')
    expect(noteTexts()).toEqual(['x'])
  })

  it('after Stop encrypting, focus is on Set password…, in Settings', async () => {
    await setBackupPassword('pw')
    const user = userEvent.setup()
    const settings = await openSettings()
    await user.click(await settings.findByRole('button', { name: 'Remove' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Stop encrypting backups?' })
    await user.click(within(confirm).getByRole('button', { name: 'Stop encrypting' }))
    const set = await settings.findByRole('button', { name: 'Set password…' })
    await settled()
    expect(set).toHaveFocus()
    await user.keyboard('typed')
    expect(noteTexts()).toEqual(['x'])
  })
})

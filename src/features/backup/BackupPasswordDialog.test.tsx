import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { BackupPasswordDialog } from './BackupPasswordDialog'
import { backupPasswordStore } from './backupPasswordStore'

afterEach(() => act(() => backupPasswordStore.getState().answer('cancel')))

async function openDialog() {
  render(<BackupPasswordDialog />)
  act(() => void backupPasswordStore.getState().ask('set'))
  const d = await screen.findByRole('dialog', { name: 'Protect your backups with a password' })
  return {
    d,
    password: within(d).getByLabelText('Backup password'),
    repeat: within(d).getByLabelText('Repeat password'),
    save: within(d).getByRole('button', { name: 'Set password' }),
  }
}

it('needs at least 8 characters, and says so before anything is typed', async () => {
  const user = userEvent.setup()
  const { password, repeat, save } = await openDialog()
  expect(password).toHaveAccessibleDescription('At least 8 characters.')
  await user.type(password, 'a')
  await user.type(repeat, 'a')
  await user.tab()
  expect(save).toBeDisabled()
  expect(password).toHaveAttribute('aria-invalid', 'true')
  expect(password).toHaveAccessibleDescription('Use at least 8 characters.')
})

it('says on Repeat password itself that the passwords don’t match, once typing pauses', async () => {
  const user = userEvent.setup()
  const { password, repeat, save } = await openDialog()
  await user.type(password, 'correct horse')
  await user.type(repeat, 'correct hose')
  await waitFor(() => expect(repeat).toHaveAccessibleDescription('The passwords don’t match.'))
  expect(repeat).toHaveAttribute('aria-invalid', 'true')
  expect(password).toHaveAttribute('aria-invalid', 'false')
  expect(save).toBeDisabled()
})

it('doesn’t interrupt typing: nothing is pointed out after the first letter', async () => {
  const user = userEvent.setup()
  const { d, password, repeat } = await openDialog()
  await user.type(password, 'a')
  await user.type(repeat, 'c')
  expect(within(d).queryByRole('alert')).toBeNull()
  expect(password).toHaveAttribute('aria-invalid', 'false')
  expect(repeat).toHaveAttribute('aria-invalid', 'false')
  expect(d).not.toHaveTextContent('don’t match')
  expect(d).not.toHaveTextContent('Use at least')
})

it('takes the mistake away as soon as it’s fixed, and can then save', async () => {
  const user = userEvent.setup()
  const { password, repeat, save } = await openDialog()
  await user.type(password, 'correct horse')
  await user.type(repeat, 'correct hors')
  await user.tab()
  expect(repeat).toHaveAccessibleDescription('The passwords don’t match.')
  await user.type(repeat, 'e')
  expect(repeat).toHaveAttribute('aria-invalid', 'false')
  expect(repeat).not.toHaveAccessibleDescription('The passwords don’t match.')
  expect(save).toBeEnabled()
})

import { act } from '@testing-library/react'
import { __forgetBackupKey } from '../src/features/backup/backupKey'
import { backupPasswordStore } from '../src/features/backup/backupPasswordStore'
import { importStore } from '../src/features/backup/importStore'

/** Leaves backups as a test found them: Import closed, no password question open, no key held. */
export function resetBackupState(): void {
  act(() => {
    importStore.getState().close()
    backupPasswordStore.getState().answer('cancel')
  })
  __forgetBackupKey()
}

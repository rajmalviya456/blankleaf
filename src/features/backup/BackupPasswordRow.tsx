import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { buttonClass, Row } from '../settings/controls'
import { backupKeyStore, getBackupKey, removeBackupPassword } from './backupKey'
import { backupPasswordStore } from './backupPasswordStore'

/** Settings › Data: the password every backup file is encrypted with. */
export function BackupPasswordRow() {
  const hasPassword = useStore(backupKeyStore, (s) => s.hasPassword)
  const [confirm, setConfirm] = useState(false)
  // Set password… and Change… are one button, so focus coming back from the password dialog
  // finds it under its new name. Stop encrypting takes Remove away, so focus goes there too.
  const main = useRef<HTMLButtonElement>(null)
  const removing = useRef(false)
  useEffect(() => void getBackupKey(), [])
  const ask = backupPasswordStore.getState().ask
  return (
    <Row
      label="Backup password"
      hintId="backup-password-hint"
      hint={
        hasPassword
          ? 'Backups are encrypted: they open only with this password, on any device.'
          : 'Backups aren’t encrypted: anyone who finds a backup file can read your notes.'
      }
    >
      <button
        ref={main}
        type="button"
        aria-describedby="backup-password-hint"
        onClick={() => void ask(hasPassword ? 'change' : 'set')}
        className={buttonClass}
      >
        {hasPassword ? 'Change…' : 'Set password…'}
      </button>
      {hasPassword && (
        <button
          type="button"
          aria-describedby="backup-password-hint"
          onClick={() => setConfirm(true)}
          className={buttonClass}
        >
          Remove
        </button>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Stop encrypting backups?"
        description="New backups, and the automatic ones in your backup folder, will be readable by anyone who finds them. Backups you already downloaded stay encrypted."
        confirmLabel="Stop encrypting"
        danger
        onConfirm={() => {
          removing.current = true
          void removeBackupPassword()
        }}
        onCloseAutoFocus={(e) => {
          if (!removing.current) return
          removing.current = false
          e.preventDefault()
          main.current?.focus()
        }}
      />
    </Row>
  )
}

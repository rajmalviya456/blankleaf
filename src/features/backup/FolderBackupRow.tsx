import { useRef } from 'react'
import { useStore } from 'zustand'
import { useNow } from '../../lib/useNow'
import { backupKeyStore } from './backupKey'
import { buttonClass, Row } from '../settings/controls'
import { timeAgo } from '../settings/timeAgo'
import {
  backupToFolderNow,
  chooseBackupFolder,
  folderBackupStore,
  hasBackupFolder,
  resumeFolderBackup,
  turnOffFolderBackup,
} from './folderBackup'

/** Settings › Data: turn automatic backup to a folder on and off. */
export function FolderBackupRow() {
  const { status, folderName, savedAt } = useStore(folderBackupStore)
  const encrypted = useStore(backupKeyStore, (s) => s.hasPassword)
  const now = useNow()
  /** The row's first button, whichever it is now. */
  const main = useRef<HTMLButtonElement>(null)
  const label = 'Automatic backup'
  const hasFolder = hasBackupFolder()
  if (status === 'unsupported')
    return (
      <Row
        label={label}
        hint="Your browser doesn’t support automatic backup to a folder. Export a backup now and then instead."
      >
        <span className="text-ui-12 text-fg-muted">Not available</span>
      </Row>
    )
  if (status === 'off')
    return (
      <Row
        label={label}
        hintId="folder-backup-hint"
        hint="Keeps a backup file updated in a folder you choose, encrypted with your backup password."
      >
        <button
          ref={main}
          type="button"
          aria-describedby="folder-backup-hint"
          onClick={() => void chooseBackupFolder()}
          className={buttonClass}
        >
          Choose folder…
        </button>
      </Row>
    )
  const off = (
    <button
      type="button"
      aria-describedby="folder-backup-hint"
      // Turning it off takes this button away: focus goes on to Choose folder…, not to the
      // top of Settings.
      onClick={() => void turnOffFolderBackup().then(() => main.current?.focus())}
      className={buttonClass}
    >
      Turn off
    </button>
  )
  if (status === 'paused')
    return (
      <Row
        label={label}
        hintId="folder-backup-hint"
        hint={
          hasFolder
            ? `Paused. “${folderName}” needs your permission again.`
            : 'Paused. The backup folder was moved or deleted.'
        }
      >
        <button
          ref={main}
          type="button"
          aria-describedby="folder-backup-hint"
          onClick={() => void resumeFolderBackup()}
          className={buttonClass}
        >
          {hasFolder ? 'Resume' : 'Choose folder…'}
        </button>
        {off}
      </Row>
    )
  return (
    <Row
      label={label}
      hintId="folder-backup-hint"
      hint={`Saving to “${folderName}”${encrypted ? ', encrypted' : ' — not encrypted (set a backup password)'}.${
        savedAt ? ` Last saved ${timeAgo(savedAt, now)}.` : ''
      }`}
    >
      <button
        ref={main}
        type="button"
        aria-describedby="folder-backup-hint"
        onClick={() => void backupToFolderNow()}
        className={buttonClass}
      >
        Back up now
      </button>
      {off}
    </Row>
  )
}

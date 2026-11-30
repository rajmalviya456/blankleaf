import { useRef, useState, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { useNow } from '../../lib/useNow'
import { oldestVersions } from './backup'
import { backupKeyStore } from './backupKey'
import { buttonClass, Row } from '../settings/controls'
import { timeAgo } from '../settings/timeAgo'
import {
  backupToFolderNow,
  CANT_WRITE,
  chooseBackupFolder,
  folderBackupStore,
  hasBackupFolder,
  resumeFolderBackup,
  turnOffFolderBackup,
  type FolderStatus,
  type SaveResult,
} from './folderBackup'

/** Settings › Data: turn automatic backup to a folder on and off. */
export function FolderBackupRow() {
  const { status, folderName, savedAt, oldestLeftOut } = useStore(folderBackupStore)
  const encrypted = useStore(backupKeyStore, (s) => s.hasPassword)
  const now = useNow()
  /** The row's first button, whichever it is now. */
  const main = useRef<HTMLButtonElement>(null)
  /** How the last Back up now or Resume went: said until the backup moves on to another state. */
  const [last, setLast] = useState<{ result: SaveResult; status: FolderStatus } | null>(null)
  if (last && last.status !== status) setLast(null)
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
  const said: Record<SaveResult, string> = {
    saved: `Saved to “${folderName}”.`,
    nothing: 'Nothing new to save.',
    refused: CANT_WRITE,
    cantWrite: CANT_WRITE,
    failed: 'Couldn’t save. It will try again.',
  }
  /** Cleared first, so the same words after another press are heard again. */
  const run = (action: () => Promise<SaveResult | null>) => {
    setLast(null)
    void action().then((result) => {
      if (result) setLast({ result, status: folderBackupStore.getState().status })
    })
  }
  // Below the row, and there all along: screen readers read out what appears in it.
  const withResult = (row: ReactNode) => (
    <div>
      {row}
      <p role="status" className="px-3 pb-2 text-ui-11 leading-snug text-fg-muted empty:pb-0">
        {last && said[last.result]}
      </p>
    </div>
  )
  if (status === 'off')
    return withResult(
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
      </Row>,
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
  if (status === 'paused') {
    // The folder is gone, or the browser won't let Blankleaf write there: the way back is
    // choosing it again.
    const choose = !hasFolder || last?.result === 'refused' || last?.result === 'cantWrite'
    return withResult(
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
          onClick={() => {
            if (choose) void chooseBackupFolder()
            else run(resumeFolderBackup)
          }}
          className={buttonClass}
        >
          {choose ? 'Choose folder…' : 'Resume'}
        </button>
        {off}
      </Row>,
    )
  }
  const leftOut = oldestLeftOut
    ? `, without ${oldestVersions(oldestLeftOut)}, so it stays small enough to restore`
    : ''
  return withResult(
    <Row
      label={label}
      hintId="folder-backup-hint"
      hint={`Saving to “${folderName}”${encrypted ? ', encrypted' : ' — not encrypted (set a backup password)'}.${
        savedAt ? ` Last saved ${timeAgo(savedAt, now)}${leftOut}.` : ''
      }`}
    >
      <button
        ref={main}
        type="button"
        aria-describedby="folder-backup-hint"
        onClick={() => run(() => backupToFolderNow())}
        className={buttonClass}
      >
        Back up now
      </button>
      {off}
    </Row>,
  )
}

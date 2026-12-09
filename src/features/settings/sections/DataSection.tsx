import { useEffect, useReducer, useState } from 'react'
import { useStore } from 'zustand'
import type { Settings } from '../../../domain/types'
import { formatBytes, getStorageInfo, type StorageInfo } from '../../../lib/storageInfo'
import { clearAllData } from '../../../store/dataReset'
import { canSendFiles, exportAll, pickFilesToImport, sendBackup } from '../../backup/actions'
import { InlineBackupPassword } from '../../backup/BackupPasswordDialog'
import { BackupPasswordRow } from '../../backup/BackupPasswordRow'
import { FolderBackupRow } from '../../backup/FolderBackupRow'
import { folderBackupStore } from '../../backup/folderBackup'
import { getLastBackupAt } from '../../backup/meta'
import { downloadNotesZip } from '../../export/downloadNotesZip'
import { useNow } from '../../../lib/useNow'
import { buttonClass, Row, Section, SelectBox } from '../controls'
import { timeAgo } from '../timeAgo'

interface Props {
  settings: Settings
  update(p: Partial<Settings>): void
}

function persistedText(p: StorageInfo['persisted']): string {
  if (p === true) return 'Protected — the browser won’t clear it under storage pressure.'
  if (p === false)
    return 'Not protected — the browser may clear it if the disk is low. Keep backups.'
  return 'Your browser doesn’t report storage protection. Keep backups.'
}

export function DataSection({ settings: s, update }: Props) {
  const [info, setInfo] = useState<StorageInfo | null>(null)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const now = useNow()
  // Read on every render. A Back up… here, or an automatic backup (the folder row's time),
  // renders the section again, so it never shows the time from when Settings opened.
  const [, backedUp] = useReducer((n: number) => n + 1, 0)
  useStore(folderBackupStore, (f) => f.savedAt)
  const lastBackup = getLastBackupAt()
  // AirDrop, Nearby Share, Mail, Save to Files…: wherever the device can share files.
  const [canSend] = useState(canSendFiles)

  useEffect(() => {
    let alive = true
    void getStorageInfo().then((i) => alive && setInfo(i))
    return () => {
      alive = false
    }
  }, [])

  return (
    <Section title="Data">
      <Row label="Storage" hint={info ? persistedText(info.persisted) : 'Checking…'}>
        <span className="text-ui-12 tabular-nums text-fg-muted">
          {info?.usage != null ? `${formatBytes(info.usage)} used` : '—'}
        </span>
      </Row>
      <Row
        label="Back up"
        hintId="backup-hint"
        hint={`Save all notes to one file you can import again. Moving to a new browser? ${
          canSend ? 'Send' : 'Save'
        } a backup, open Blankleaf there and import it.${
          lastBackup ? ` Last backup ${timeAgo(lastBackup, now)}.` : ' No backup yet.'
        }`}
      >
        <button
          type="button"
          aria-describedby="backup-hint"
          onClick={() => void exportAll().then(backedUp)}
          className={buttonClass}
        >
          Back up…
        </button>
        {canSend && (
          <button
            type="button"
            aria-describedby="backup-hint"
            onClick={() => void sendBackup().then(backedUp)}
            className={buttonClass}
          >
            Send…
          </button>
        )}
        <button
          type="button"
          aria-describedby="backup-hint"
          onClick={pickFilesToImport}
          className={buttonClass}
        >
          Import…
        </button>
      </Row>
      <InlineBackupPassword when={['export']} />
      <BackupPasswordRow />
      <InlineBackupPassword when={['set', 'change']} />
      <Row
        label="Download as files"
        hintId="download-files-hint"
        hint="Every note as its own file (.md, .txt, .py, …) in one .zip, to open in any app. Not encrypted."
      >
        <button
          type="button"
          aria-describedby="download-files-hint"
          onClick={() => void downloadNotesZip()}
          className={buttonClass}
        >
          Download .zip
        </button>
      </Row>
      <FolderBackupRow />
      <InlineBackupPassword when={['folder']} />
      <Row label="Remind me to back up">
        <SelectBox
          label="Remind me to back up"
          value={s.backupReminderDays}
          onChange={(backupReminderDays) => update({ backupReminderDays })}
          options={[
            { value: 0, label: 'Never' },
            { value: 3, label: 'Every 3 days' },
            { value: 7, label: 'Every week' },
            { value: 14, label: 'Every 2 weeks' },
            { value: 30, label: 'Every month' },
          ]}
        />
      </Row>
      <div className="space-y-2 px-3 py-3">
        <p className="text-ui-12.5 text-danger">Clear all data</p>
        <p id="clear-all-hint" className="text-ui-11 leading-snug text-fg-faint">
          Permanently deletes every note, the Trash, your open tabs and settings in this browser.
          This can’t be undone. Type <strong className="text-fg-muted">delete</strong> to confirm.
        </p>
        <div className="flex gap-2">
          <input
            aria-label="Type delete to confirm"
            aria-describedby="clear-all-hint"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Type delete"
            className="w-32 rounded-md border border-border-field bg-bg-sunken px-2 py-1 text-ui-12 text-fg outline-none transition-colors focus:border-danger focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--danger)_15%,transparent)] max-sm:h-11"
          />
          <button
            type="button"
            aria-describedby="clear-all-hint"
            disabled={confirm.trim().toLowerCase() !== 'delete' || busy}
            onClick={() => {
              setBusy(true)
              void clearAllData()
            }}
            className="rounded-md bg-danger px-2.5 py-1 text-ui-12 text-danger-fg disabled:cursor-not-allowed disabled:opacity-40 max-sm:min-h-11 max-sm:px-3"
          >
            Clear all data
          </button>
        </div>
      </div>
    </Section>
  )
}

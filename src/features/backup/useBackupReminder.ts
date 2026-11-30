import { useEffect } from 'react'
import { getStore } from '../../store/store'
import { toast } from '../../ui/toast'
import { exportAll } from './backupActions'
import { folderBackupStore } from './folderBackupStore'
import { getLastBackupAt } from './meta'
import { hasWrittenNotes, shouldRemindBackup } from './reminder'

const CHECK_EVERY_MS = 60 * 60 * 1000
/** Automatic backup saves 30 s after opening and after each change: much later, it's failing. */
const FOLDER_SAVE_GRACE_MS = 5 * 60 * 1000

/** At most one "time to back up" toast per session: at start, hourly, and after zen mode. */
export function useBackupReminder(): void {
  useEffect(() => {
    let shown = false
    // Opening the app counts as a change: automatic backup saves then too.
    let changedAt = Date.now()
    /** Automatic backup is on and has saved since the last change, or will soon. */
    const folderKeepsUp = () => {
      const { status, savedAt } = folderBackupStore.getState()
      if (status !== 'on') return false
      return (savedAt ?? 0) >= changedAt || Date.now() - changedAt < FOLDER_SAVE_GRACE_MS
    }
    const check = () => {
      if (shown) return
      const s = getStore().getState()
      // Not over the page while someone is writing in zen: asked again once it's over.
      if (s.session.zen) return
      // The notes don't live only in this browser while a folder gets a copy of each change.
      if (folderKeepsUp()) return
      const hasNotes = hasWrittenNotes(s.notes)
      if (
        !shouldRemindBackup(getLastBackupAt(), s.settings.backupReminderDays, hasNotes, Date.now())
      )
        return
      shown = true
      toast('Your notes live only in this browser. Save a backup file now and then.', {
        tone: 'warn',
        durationMs: 0,
        action: { label: 'Export backup', run: () => void exportAll() },
      })
    }
    let first = setTimeout(check, 5000)
    const timer = setInterval(check, CHECK_EVERY_MS)
    const unsubscribe = getStore().subscribe((s, prev) => {
      if (s.notes !== prev.notes) changedAt = Date.now()
      if (prev.session.zen && !s.session.zen) {
        clearTimeout(first)
        first = setTimeout(check, 5000)
      }
    })
    return () => {
      clearTimeout(first)
      clearInterval(timer)
      unsubscribe()
    }
  }, [])
}

/**
 * "Download all as files", from Settings or the command palette. Its code downloads on first
 * use: if that fails (offline before it was saved for offline use), it says so, and the next
 * try downloads it again.
 */
import { toast } from '../../ui/toast'

export function downloadNotesZip(): Promise<void> {
  return import('./notesZip')
    .then((m) => m.downloadAllAsFiles())
    .catch((e: unknown) => {
      console.error('Blankleaf: couldn’t make the notes .zip', e)
      toast('Couldn’t download your notes as files. Check your connection, then try again.', {
        tone: 'warn',
      })
    })
}

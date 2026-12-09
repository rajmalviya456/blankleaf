/**
 * Export, save and import, as start-up code calls them: the code itself (backups, encryption,
 * import parsing) downloads after start-up, or on first use if that comes sooner.
 */
import { retryable } from '../../lib/retryable'
import { toast } from '../../ui/toast'

type Actions = typeof import('./actions')

const loadActions = retryable(() => import('./actions'))

/** The backup code; a download that fails says so once and is tried again next time. */
function actions(): Promise<Actions | null> {
  return loadActions().catch((e: unknown) => {
    console.error('Blankleaf: couldn’t load backups and import', e)
    toast('Couldn’t load that. Check your connection, then try again.', { tone: 'warn' })
    return null
  })
}

/** Start downloading it once the app is up, so a click later doesn't wait. */
export const preloadBackupActions = (): void => void actions()

export async function exportAll(...args: Parameters<Actions['exportAll']>): Promise<void> {
  await (await actions())?.exportAll(...args)
}

export function exportNote(id: string): void {
  void actions().then((a) => a?.exportNote(id))
}

export async function saveNoteAsFile(id: string): Promise<void> {
  await (await actions())?.saveNoteAsFile(id)
}

export async function importFileList(
  ...args: Parameters<Actions['importFileList']>
): Promise<void> {
  await (await actions())?.importFileList(...args)
}

export function pickFilesToImport(): void {
  void actions().then((a) => a?.pickFilesToImport())
}

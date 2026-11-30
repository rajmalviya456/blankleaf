/**
 * Where automatic folder backup stands, for the app's other parts to read (the reminder, the
 * settings row) without loading the code that writes the files (folderBackup.ts).
 */
import { createStore } from 'zustand/vanilla'

export type FolderStatus = 'unsupported' | 'off' | 'on' | 'paused'

export interface FolderBackupState {
  status: FolderStatus
  folderName: string | null
  savedAt: number | null
  /** How many of the oldest versions the last save left out, so it stays small enough to restore. */
  oldestLeftOut: number
}

export const folderBackupStore = createStore<FolderBackupState>()(() => ({
  status: 'off',
  folderName: null,
  savedAt: null,
  oldestLeftOut: 0,
}))

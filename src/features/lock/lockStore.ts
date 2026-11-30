import { createStore } from 'zustand'
import type { SelectionStats } from '../../lib/textStats'
import { focusStaysOnTab } from '../editor/activeView'

interface LockUiState {
  /** Note the "Lock with password" dialog is open for, if any. */
  noteId: string | null
  open(noteId: string): void
  close(): void
}

export const lockStore = createStore<LockUiState>()((set) => ({
  noteId: null,
  open: (noteId) => set({ noteId }),
  close: () => set({ noteId: null }),
}))

/** The status bar's counts for a locked note while it's unlocked: numbers, never its text. */
export interface UnlockedCounts {
  noteId: string
  line: number
  col: number
  words: number
  chars: number
  selected: SelectionStats | null
}

export const unlockedStore = createStore<{ counts: UnlockedCounts | null }>()(() => ({
  counts: null,
}))

/**
 * Put focus on the locked note's Password field, as an opened note takes the cursor: when focus
 * is on nothing (the note's text that had it has just gone, say) or on the tab clicked to open
 * the note. Never taken from a dialog, from tabs the arrow keys are moving along, or from
 * anything else in use.
 */
export function focusPassword(): void {
  const field = document.querySelector<HTMLInputElement>('input[data-unlock]')
  const at = document.activeElement
  const free =
    !at ||
    at === document.body ||
    !at.isConnected ||
    (at.getAttribute('role') === 'tab' && !focusStaysOnTab())
  if (field && free) field.focus()
}

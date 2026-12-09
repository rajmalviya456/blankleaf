import { createStore } from 'zustand'

export interface NoteDialogState {
  /** Note the dialog is open for, if any. */
  noteId: string | null
  open(noteId: string): void
  close(): void
}

/** Open state for a dialog that acts on one note at a time. */
export const createNoteDialogStore = () =>
  createStore<NoteDialogState>()((set) => ({
    noteId: null,
    open: (noteId) => set({ noteId }),
    close: () => set({ noteId: null }),
  }))

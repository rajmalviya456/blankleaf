import { createStore } from 'zustand'

interface HistoryUiState {
  /** Note whose version history is open, if any. */
  noteId: string | null
  /** Counts each opening, so every one starts on "Now" (the dialog stays mounted between). */
  opened: number
  open(noteId: string): void
  close(): void
}

export const historyStore = createStore<HistoryUiState>()((set, get) => ({
  noteId: null,
  opened: 0,
  open: (noteId) => set({ noteId, opened: get().opened + 1 }),
  close: () => set({ noteId: null }),
}))

import { createStore } from 'zustand/vanilla'
import type { LanguageId, NoteMode } from '../../domain/types'
import { getStore } from '../../store/store'

/** A format auto-detect picked, and how the note looked before, for Undo to put back. */
export interface Detected {
  noteId: string
  language: LanguageId
  before: { mode: NoteMode; wrap: boolean }
}

interface DetectState {
  detected: Detected | null
  /** Guesses undone, per note: auto-detect doesn't make them again. */
  undone: Record<string, LanguageId[]>
  /** Save auto-detect's guess for a note, and show the chip if you can see what changed. */
  guessed(noteId: string, language: LanguageId): void
  clear(): void
  /** Undo a guess: the note gets back the format it had (Markdown (auto), say). */
  undo(detected: Detected): void
}

/** Put a note's line wrapping back, if a format change switched it rather than its owner. */
function restoreWrap(noteId: string, wrap: boolean) {
  const s = getStore().getState()
  if (s.notes[noteId]?.wrap === wrap || s.session.perTab[noteId]?.wrapTouched) return
  s.toggleWrap(noteId)
  // Toggling counts as by hand; this wasn't.
  s.setViewState(noteId, { wrapTouched: false })
}

/** The format auto-detect just picked, so the chip can say so. */
export const detectStore = createStore<DetectState>((set, get) => ({
  detected: null,
  undone: {},
  guessed(noteId, language) {
    const s = getStore().getState()
    const note = s.notes[noteId]
    if (!note || get().undone[noteId]?.includes(language)) return
    const before = { mode: note.mode, wrap: note.wrap }
    s.setLanguage(noteId, language)
    // Markdown, for a note already shown as Markdown, changes nothing you can see.
    if (language === 'markdown' && before.mode === 'markdown') restoreWrap(noteId, before.wrap)
    else set({ detected: { noteId, language, before } })
  },
  clear: () => set({ detected: null }),
  undo({ noteId, language, before }) {
    const { undone } = get()
    set({ detected: null, undone: { ...undone, [noteId]: [...(undone[noteId] ?? []), language] } })
    const s = getStore().getState()
    s.setLanguage(noteId, 'auto')
    s.setNoteMode(noteId, before.mode)
    restoreWrap(noteId, before.wrap)
  },
}))

import { languageMeta } from '../../domain/languages'
import type { LanguageId, NoteMode } from '../../domain/types'
import { getStore } from '../../store/store'

/** "Python", or "Plain text (auto)" / "Markdown (auto)" while auto-detecting. */
export function formatLabel(lang: LanguageId, mode: NoteMode): string {
  return lang === 'auto'
    ? `${mode === 'markdown' ? 'Markdown' : 'Plain text'} (auto)`
    : languageMeta(lang).label
}

/**
 * Set a note's format; picking auto re-detects at once (the detector's code downloads the first
 * time) so the label doesn't lag.
 */
export async function chooseFormat(noteId: string, value: string): Promise<void> {
  const s = getStore().getState()
  const next = value as LanguageId
  // A Markdown note's lists look like YAML: read it as the Markdown it was, unless it's plainly not.
  const markdown = s.notes[noteId]?.mode === 'markdown'
  s.setLanguage(noteId, next)
  if (next !== 'auto') return
  const { detectLanguage } = await import('../../domain/detectLanguage')
  const now = getStore().getState()
  // Another format chosen meanwhile: that one stands.
  if (now.notes[noteId]?.language !== 'auto') return
  const guess = detectLanguage(now.notes[noteId]?.content ?? '', markdown)
  if (guess !== 'plaintext') now.setLanguage(noteId, guess)
}

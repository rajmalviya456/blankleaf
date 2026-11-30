import type { Note } from './types'

/**
 * When the note's text or title last changed, as "Last edited" shows it. Notes saved before
 * `editedAt` existed go by their last change of any kind.
 */
export const lastEdited = (note: Pick<Note, 'editedAt' | 'updatedAt'>): number =>
  note.editedAt ?? note.updatedAt

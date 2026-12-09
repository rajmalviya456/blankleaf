import { describe, expect, it } from 'vitest'
import { createNoteDialogStore } from './noteDialogStore'

describe('createNoteDialogStore', () => {
  it('starts closed, opens for a note, and closes', () => {
    const store = createNoteDialogStore()
    expect(store.getState().noteId).toBeNull()
    store.getState().open('n1')
    expect(store.getState().noteId).toBe('n1')
    store.getState().open('n2')
    expect(store.getState().noteId).toBe('n2')
    store.getState().close()
    expect(store.getState().noteId).toBeNull()
  })

  it('makes a separate store each time', () => {
    const a = createNoteDialogStore()
    const b = createNoteDialogStore()
    a.getState().open('n1')
    expect(b.getState().noteId).toBeNull()
  })
})

import { act } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { trashWithUndo } from './trashWithUndo'

afterEach(() => toastStore.getState().clear())

function setup(names = ['one', 'two', 'three']) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const ids = names.map((content) => s().newNote({ content }))
  return { s, ids }
}
const undo = () => act(() => toastStore.getState().toasts.at(-1)!.action!.run())

describe('trashWithUndo', () => {
  it('moves the note to Trash and says so, with an Undo', () => {
    const { s, ids } = setup()
    trashWithUndo(ids[1])
    expect(s().notes[ids[1]].deletedAt).not.toBeNull()
    expect(s().session.openTabIds).toEqual([ids[0], ids[2]])
    const t = toastStore.getState().toasts.at(-1)!
    expect(t.msg).toBe('Moved “two” to Trash')
    expect(t.action?.label).toBe('Undo')
  })

  it('Undo brings the open note back to its tab, in its place, and active again', () => {
    const { s, ids } = setup()
    act(() => s().setActive(ids[1]))
    trashWithUndo(ids[1])
    undo()
    expect(s().notes[ids[1]].deletedAt).toBeNull()
    expect(s().session.openTabIds).toEqual(ids)
    expect(s().session.activeTabId).toBe(ids[1])
  })

  it('Undo for a tab in the background keeps the note you were on', () => {
    const { s, ids } = setup()
    act(() => s().setActive(ids[2]))
    trashWithUndo(ids[0])
    undo()
    expect(s().session.openTabIds).toEqual(ids)
    expect(s().session.activeTabId).toBe(ids[2])
  })

  it('Undo for a tab in the background leaves you on the tab you are on now', () => {
    const { s, ids } = setup()
    act(() => s().setActive(ids[0]))
    trashWithUndo(ids[1])
    act(() => s().setActive(ids[2]))
    undo()
    expect(s().session.openTabIds).toEqual(ids)
    expect(s().session.activeTabId).toBe(ids[2])
  })

  it('Undo for a note that had no tab restores it without opening one', () => {
    const { s, ids } = setup()
    act(() => s().closeTab(ids[0]))
    trashWithUndo(ids[0])
    undo()
    expect(s().notes[ids[0]].deletedAt).toBeNull()
    expect(s().session.openTabIds).toEqual([ids[1], ids[2]])
  })

  it('Undo puts the pin back', () => {
    const { s, ids } = setup()
    act(() => s().togglePin(ids[2]))
    trashWithUndo(ids[2])
    undo()
    expect(s().notes[ids[2]].pinned).toBe(true)
    expect(s().session.openTabIds[0]).toBe(ids[2])
  })

  it('Undo puts the note beside back: for the active note, and for the one beside it', () => {
    const { s, ids } = setup(['one', 'two'])
    const [a, b] = ids
    act(() => s().setActive(b))
    act(() => s().setSplitNote(a))
    trashWithUndo(b)
    expect(s().session.splitNoteId).toBeNull()
    undo()
    expect(s().session.activeTabId).toBe(b)
    expect(s().session.splitNoteId).toBe(a)

    trashWithUndo(a)
    expect(s().session.splitNoteId).toBeNull()
    undo()
    expect(s().session.activeTabId).toBe(b)
    expect(s().session.splitNoteId).toBe(a)
  })

  it('Undo leaves a note put beside meanwhile where it is', () => {
    const { s, ids } = setup()
    const [a, b, c] = ids
    act(() => s().setActive(b))
    act(() => s().setSplitNote(a))
    trashWithUndo(a)
    act(() => s().setSplitNote(c))
    undo()
    expect(s().session.splitNoteId).toBe(c)
  })

  it('Undo brings the note back as it was shown: in Preview, scrolled and selected where it was', () => {
    const { s, ids } = setup()
    const id = ids[2]
    act(() => s().setNoteMode(id, 'markdown'))
    act(() => s().setViewState(id, { previewMode: 'preview', scrollTop: 240, anchor: 1, head: 3 }))
    trashWithUndo(id)
    expect(s().session.perTab[id]).toBeUndefined()
    undo()
    expect(s().session.perTab[id]).toMatchObject({
      previewMode: 'preview',
      scrollTop: 240,
      anchor: 1,
      head: 3,
    })
  })

  it('Undo does nothing once the note is gone for good', () => {
    const { s, ids } = setup()
    trashWithUndo(ids[1])
    act(() => s().purgeNote(ids[1]))
    undo()
    expect(s().notes[ids[1]]).toBeUndefined()
    expect(s().session.openTabIds).toEqual([ids[0], ids[2]])
  })
})

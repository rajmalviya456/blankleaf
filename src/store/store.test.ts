import { stubMedia } from '../../tests/media'
import { CLOSED_STACK_MAX, DEFAULT_SETTINGS, newNoteDraft } from '../domain/defaults'
import { displayTitle } from '../domain/title'
import type { LockedContent, Note } from '../domain/types'
import { startOnBlankLeaf } from './freshStart'
import { activeNote, liveNotesSorted, orderedTabs, trashedNotes } from './selectors'
import { createAppStore } from './store'

function setup() {
  let t = 1000
  const store = createAppStore(undefined, () => ++t)
  return { store, s: () => store.getState() }
}

/** Create a tab with content so closing it keeps the note. */
function filled(store: ReturnType<typeof createAppStore>, content = 'text') {
  const id = store.getState().newNote()
  store.getState().updateContent(id, content)
  return id
}

describe('app store: tabs', () => {
  it('newNote opens and activates a tab right of the active one', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    s().setActive(a)
    const c = s().newNote()
    expect(s().session.openTabIds).toEqual([a, c, b])
    expect(s().session.activeTabId).toBe(c)
  })

  it('closeTab on empty untitled note removes the note entirely', () => {
    const { s } = setup()
    const id = s().newNote()
    s().closeTab(id)
    expect(s().notes[id]).toBeUndefined()
    expect(s().session.openTabIds).toEqual([])
    expect(s().session.closedStack).toEqual([])
  })

  it('closeTab on non-empty note keeps note, removes tab, pushes closedStack', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().closeTab(id)
    expect(s().notes[id]).toBeDefined()
    expect(s().session.openTabIds).toEqual([])
    expect(s().session.closedStack).toEqual([id])
  })

  it('closedStack is capped at 20', () => {
    const { store, s } = setup()
    const ids = Array.from({ length: 25 }, () => filled(store))
    ids.forEach((id) => s().closeTab(id))
    expect(s().session.closedStack).toHaveLength(CLOSED_STACK_MAX)
    expect(s().session.closedStack.at(-1)).toBe(ids.at(-1))
  })

  it('reopenClosedTab restores the last closed tab and skips trashed/missing ids', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    s().closeTab(a)
    s().closeTab(b)
    s().trashNote(b)
    s().reopenClosedTab()
    expect(s().session.openTabIds).toEqual([a])
    expect(s().session.activeTabId).toBe(a)
    expect(s().session.closedStack).toEqual([])
  })

  it('closeTab on pinned note is a no-op', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().togglePin(id)
    s().closeTab(id)
    expect(s().session.openTabIds).toEqual([id])
  })

  it('closeOthers and closeToRight keep pinned tabs', () => {
    const { store, s } = setup()
    const p = filled(store, 'p')
    s().togglePin(p)
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    const c = filled(store, 'c')
    s().closeToRight(a)
    expect(s().session.openTabIds).toEqual([p, a])
    s().openNote(b)
    s().openNote(c)
    s().closeOthers(b)
    expect(s().session.openTabIds).toEqual([p, b])
    expect(s().session.activeTabId).toBe(b)
  })

  it('moveTab cannot place an unpinned tab before a pinned one', () => {
    const { store, s } = setup()
    const p = filled(store, 'p')
    s().togglePin(p)
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    s().moveTab(2, 0)
    expect(s().session.openTabIds).toEqual([p, b, a])
  })

  it('togglePin moves the tab into the pinned group', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    s().togglePin(b)
    expect(s().session.openTabIds).toEqual([b, a])
    expect(s().notes[b].pinned).toBe(true)
    expect(orderedTabs(s()).map((n) => n.id)).toEqual([b, a])
  })

  it('closing the last tab leaves activeTabId null', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().closeTab(id)
    expect(s().session.activeTabId).toBeNull()
    expect(activeNote(s())).toBeNull()
  })

  it('closing the active tab activates its right neighbour, else the left', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    const c = filled(store, 'c')
    s().setActive(b)
    s().closeTab(b)
    expect(s().session.activeTabId).toBe(c)
    s().closeTab(c)
    expect(s().session.activeTabId).toBe(a)
  })

  it('goToTab(9) targets the last tab when fewer than 9 exist', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    filled(store, 'b')
    const c = filled(store, 'c')
    s().goToTab(9)
    expect(s().session.activeTabId).toBe(c)
    s().goToTab(1)
    expect(s().session.activeTabId).toBe(a)
  })

  it('nextTab wraps around', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    s().nextTab(1)
    expect(s().session.activeTabId).toBe(a)
    s().nextTab(-1)
    expect(s().session.activeTabId).toBe(b)
  })
})

describe('app store: notes', () => {
  it('renameNote trims and treats empty as auto-title', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().renameNote(id, '  Plan  ')
    expect(s().notes[id].title).toBe('Plan')
    s().renameNote(id, '   ')
    expect(s().notes[id].title).toBeNull()
  })

  it('a rename that leaves the name as it was changes nothing', () => {
    const { store, s } = setup()
    const id = filled(store, 'Shopping\nmilk')
    const automatic = s().notes[id]
    // Emptied when it was automatic already: not an edit, nothing to save.
    s().renameNote(id, '')
    s().renameNote(id, '   ')
    expect(s().notes[id]).toBe(automatic)
    s().renameNote(id, 'Plan')
    const named = s().notes[id]
    s().renameNote(id, ' Plan ')
    expect(s().notes[id]).toBe(named)
  })

  it('updateContent bumps updatedAt', () => {
    const { s } = setup()
    const id = s().newNote()
    const before = s().notes[id].updatedAt
    s().updateContent(id, 'x')
    expect(s().notes[id].content).toBe('x')
    expect(s().notes[id].updatedAt).toBeGreaterThan(before)
  })

  it('trashNote sets deletedAt, bumps updatedAt, closes its tab', () => {
    const { store, s } = setup()
    const id = filled(store)
    const before = s().notes[id].updatedAt
    s().trashNote(id)
    expect(s().notes[id].deletedAt).not.toBeNull()
    expect(s().notes[id].updatedAt).toBeGreaterThan(before)
    expect(s().session.openTabIds).toEqual([])
    expect(trashedNotes(s()).map((n) => n.id)).toEqual([id])
    expect(liveNotesSorted(s())).toEqual([])
  })

  it('trashNote works on a pinned note and unpins it', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().togglePin(id)
    s().trashNote(id)
    expect(s().notes[id].pinned).toBe(false)
    expect(s().session.openTabIds).toEqual([])
  })

  it('restoreNote clears deletedAt and bumps updatedAt', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().trashNote(id)
    const before = s().notes[id].updatedAt
    s().restoreNote(id)
    expect(s().notes[id].deletedAt).toBeNull()
    expect(s().notes[id].updatedAt).toBeGreaterThan(before)
  })

  it('purgeNote and emptyTrash only remove trashed notes', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    const c = filled(store, 'c')
    s().purgeNote(a)
    expect(s().notes[a]).toBeDefined()
    s().trashNote(a)
    s().trashNote(b)
    s().purgeNote(a)
    expect(s().notes[a]).toBeUndefined()
    s().emptyTrash()
    expect(s().notes[b]).toBeUndefined()
    expect(s().notes[c]).toBeDefined()
  })

  it('duplicateNote copies content and opens next to the original', () => {
    const { store, s } = setup()
    const a = filled(store, 'hello')
    const b = filled(store, 'b')
    const copy = s().duplicateNote(a)
    expect(s().notes[copy].content).toBe('hello')
    expect(s().notes[copy].title).toBe('hello (copy)')
    expect(s().session.openTabIds).toEqual([a, copy, b])
  })

  it('duplicateNote makes a plain note, not a second member of the pad', () => {
    const { store, s } = setup()
    const a = filled(store, 'hello')
    store.setState((st) => ({
      notes: {
        ...st.notes,
        [a]: { ...st.notes[a], pad: { id: 'bpad-x', role: 'owner', state: 'live' } },
      },
    }))
    const copy = s().duplicateNote(a)
    expect(s().notes[a].pad).toBeDefined()
    expect(s().notes[copy]).not.toHaveProperty('pad')
  })

  it('importNotes never adds a pad link to a note', () => {
    const { store, s } = setup()
    const pad = { id: 'bpad-x', role: 'guest', state: 'live' } as const
    const src = filled(store)
    s().importNotes([{ ...s().notes[src], id: 'imp', pad }])
    expect(s().notes.imp).not.toHaveProperty('pad')
  })

  it('liveNotesSorted puts pinned first, then most recently edited', () => {
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    const c = filled(store, 'c')
    s().togglePin(a)
    s().updateContent(b, 'b2')
    expect(liveNotesSorted(s()).map((n) => n.id)).toEqual([a, b, c])
  })

  it('setViewState merges with defaults', () => {
    const { s } = setup()
    const id = s().newNote()
    s().setViewState(id, { head: 5 })
    expect(s().session.perTab[id]).toEqual({
      anchor: 0,
      head: 5,
      scrollTop: 0,
      previewMode: 'edit',
    })
  })
})

describe('app store: formats', () => {
  it('choosing a code or log format turns wrap off', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().setLanguage(id, 'python')
    expect(s().notes[id]).toMatchObject({ language: 'python', wrap: false, mode: 'plain' })
    s().setLanguage(id, 'plaintext')
    expect(s().notes[id].wrap).toBe(true)
  })

  it('keeps wrap once the user toggled it on this tab', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().toggleWrap(id)
    s().toggleWrap(id)
    expect(s().session.perTab[id].wrapTouched).toBe(true)
    s().setLanguage(id, 'log')
    expect(s().notes[id].wrap).toBe(true)
  })

  it('markdown format switches the note to markdown mode and back', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().setLanguage(id, 'markdown')
    expect(s().notes[id].mode).toBe('markdown')
    s().setLanguage(id, 'json')
    expect(s().notes[id].mode).toBe('plain')
  })

  it('auto keeps the current wrap and mode', () => {
    const { store, s } = setup()
    const id = filled(store)
    s().setLanguage(id, 'go')
    s().setLanguage(id, 'auto')
    expect(s().notes[id]).toMatchObject({ language: 'auto', wrap: false, mode: 'plain' })
  })
})

describe('app store: reveal', () => {
  it('reveal records a request and the selection for the note', () => {
    const { store, s } = setup()
    const id = filled(store, 'hello world')
    s().reveal(id, 6, 11)
    expect(s().ui.reveal).toMatchObject({ noteId: id, from: 6, to: 11, nonce: 1 })
    expect(s().session.perTab[id]).toMatchObject({ anchor: 6, head: 11 })
    s().reveal(id, 6, 11)
    expect(s().ui.reveal?.nonce).toBe(2)
  })
})

describe('app store: text size per note', () => {
  it('sets one note’s size, clamped, leaving Settings and other notes alone', () => {
    const s = createAppStore().getState
    const a = s().newNote({ content: 'a' })
    const b = s().newNote({ content: 'b' })
    s().setNoteFontSize(a, 99, false)
    expect(s().notes[a].fontSize).toBe(72)
    expect(s().notes[b].fontSize).toBeUndefined()
    expect(s().settings.editorFontSize).toBe(14)
    s().setNoteFontSize(a, 18, true)
    expect(s().notes[a].phoneFontSize).toBe(18)
    expect(s().notes[a].fontSize).toBe(72)
  })

  it('going back to the Settings size follows Settings again', () => {
    const s = createAppStore().getState
    const a = s().newNote({ content: 'a' })
    s().setNoteFontSize(a, 15, false)
    s().setNoteFontSize(a, 14, false)
    expect(s().notes[a].fontSize).toBeUndefined()
  })

  it('a duplicate keeps the size', () => {
    const s = createAppStore().getState
    const a = s().newNote({ content: 'a' })
    s().setNoteFontSize(a, 20, false)
    const copy = s().duplicateNote(a)
    expect(s().notes[copy].fontSize).toBe(20)
  })
})

describe('app store: the side note stays consistent', () => {
  let media: ReturnType<typeof stubMedia> | undefined
  afterEach(() => media?.restore())

  it('closing the active tab never leaves the side note as the active one', () => {
    const { store, s } = setup()
    const a = filled(store)
    const b = filled(store)
    const c = filled(store)
    s().setActive(b)
    s().setSplitNote(c)
    s().closeTab(b)
    expect(s().session.activeTabId).toBe(c)
    expect(s().session.splitNoteId).toBeNull()
    void a
  })

  it('going through the tabs never changes the note beside', () => {
    // Shown beside: two notes side by side need 900px.
    media = stubMedia({ wide: true })
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    const c = filled(store, 'c')
    s().setActive(a)
    s().setSplitNote(c)
    const seen: (string | null)[] = []
    for (let i = 0; i < 3; i++) {
      s().nextTab(1)
      seen.push(s().session.activeTabId)
      expect(s().session.splitNoteId).toBe(c)
    }
    // The side note's tab is skipped.
    expect(seen).toEqual([b, a, b])
    s().nextTab(-1)
    expect(s().session).toMatchObject({ activeTabId: a, splitNoteId: c })
    s().goToTab(3)
    expect(s().session).toMatchObject({ activeTabId: a, splitNoteId: c })
    s().goToTab(2)
    expect(s().session).toMatchObject({ activeTabId: b, splitNoteId: c })
    // Choosing its tab still swaps the two.
    s().setActive(c)
    expect(s().session).toMatchObject({ activeTabId: c, splitNoteId: b })
  })

  it('below 900px, where the note beside can’t show, its tab is one like any other', () => {
    media = stubMedia({ wide: false })
    const { store, s } = setup()
    const a = filled(store, 'a')
    const b = filled(store, 'b')
    filled(store, 'c')
    s().setActive(a)
    s().setSplitNote(b)
    // Next tab reaches it…
    s().nextTab(1)
    expect(s().session.activeTabId).toBe(b)
    s().nextTab(-1)
    expect(s().session.activeTabId).toBe(a)
    // …and so does its number (Alt+2).
    s().goToTab(2)
    expect(s().session.activeTabId).toBe(b)
  })

  it('a note trashed in another window leaves the side and the closed list', () => {
    const { store, s } = setup()
    const a = filled(store)
    const x = filled(store)
    s().closeTab(x)
    s().setActive(a)
    s().setSplitNote(x)
    s().applyRemoteNote({ ...s().notes[x], deletedAt: 5000, rev: 2 })
    expect(s().session.splitNoteId).toBeNull()
    expect(s().session.closedStack).not.toContain(x)
  })

  it('importing a newer trashed copy of an open note closes its tab; pins are kept', () => {
    const { store, s } = setup()
    const a = filled(store)
    const p = filled(store)
    s().togglePin(p)
    s().importNotes([
      { ...s().notes[a], content: 'gone', deletedAt: 9000, updatedAt: 9000 },
      { ...s().notes[p], content: 'newer', updatedAt: 9000 },
    ])
    expect(s().session.openTabIds).not.toContain(a)
    expect(s().notes[p].pinned).toBe(true)
  })

  it('a pinned note that an import moves to Trash loses its pin, like trashing it here', () => {
    const { store, s } = setup()
    const p = filled(store)
    s().togglePin(p)
    s().importNotes([{ ...s().notes[p], deletedAt: 9000, updatedAt: 9000 }])
    expect(s().notes[p].pinned).toBe(false)
    s().restoreNote(p)
    // Back in the list as an ordinary note, not a pinned one without its tab.
    expect(s().notes[p]).toMatchObject({ deletedAt: null, pinned: false })
  })
})

describe('app store: locked notes', () => {
  it('never takes plain text (a stale history restore or Undo from another window)', () => {
    const { store, s } = setup()
    const id = filled(store, 'secret')
    s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'Locked')
    s().updateContent(id, 'secret again')
    expect(s().notes[id].content).toBe('')
  })

  it('renamed to nothing, it is called “Locked note” at once, as it is after a reload', () => {
    const { store, s } = setup()
    const id = filled(store, 'secret')
    s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'Plan')
    s().renameNote(id, '')
    expect(displayTitle(s().notes[id])).toBe('Locked note')
    // That's its automatic name: emptying the box again changes nothing.
    const before = s().notes[id]
    s().renameNote(id, '')
    expect(s().notes[id]).toBe(before)
    // Unlocked, it's named after its first line again.
    s().removeLock(id, 'secret')
    expect(displayTitle(s().notes[id])).toBe('secret')
  })
})

describe('app store: Windows line endings', () => {
  it('notes keep one kind of line break, however their text arrives', () => {
    const { s } = setup()
    const id = s().newNote({ content: 'one\r\ntwo\rthree' })
    expect(s().notes[id].content).toBe('one\ntwo\nthree')
    s().updateContent(id, 'a\r\nb')
    expect(s().notes[id].content).toBe('a\nb')
    s().importNotes([{ ...s().notes[id], id: 'imported', content: 'x\r\ny', updatedAt: 99999 }])
    expect(s().notes.imported.content).toBe('x\ny')
  })
})

describe('app store: font per note', () => {
  it('sets one note’s font, leaving Settings and other notes alone', () => {
    const s = createAppStore().getState
    const a = s().newNote({ content: 'a' })
    const b = s().newNote({ content: 'b' })
    s().setNoteFont(a, 'serif')
    expect(s().notes[a].font).toBe('serif')
    expect(s().notes[b].font).toBeUndefined()
    expect(s().settings.editorFont).toBe('mono')
  })

  it('the Settings font, or none, follows Settings again', () => {
    const s = createAppStore().getState
    const a = s().newNote({ content: 'a' })
    s().setNoteFont(a, 'rounded')
    s().setNoteFont(a, 'mono')
    expect(s().notes[a].font).toBeUndefined()
    s().setNoteFont(a, 'sans')
    s().setNoteFont(a, undefined)
    expect(s().notes[a].font).toBeUndefined()
  })

  it('a duplicate keeps the font', () => {
    const s = createAppStore().getState
    const a = s().newNote({ content: 'a' })
    s().setNoteFont(a, 'serif')
    const copy = s().duplicateNote(a)
    expect(s().notes[copy].font).toBe('serif')
  })
})

describe('closed tabs', () => {
  it('a closed note opened again some other way leaves the reopen list', () => {
    const store = createAppStore()
    const s = () => store.getState()
    const a = s().newNote({ content: 'a' })
    s().newNote({ content: 'b' })
    s().closeTab(a)
    expect(s().session.closedStack).toContain(a)
    s().openNote(a)
    expect(s().session.closedStack).not.toContain(a)
  })

  it('tabs closed together come back in their order', () => {
    const { store, s } = setup()
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((t) => filled(store, t))
    s().setActive(c)
    s().closeToRight(c)
    s().reopenClosedTab()
    s().reopenClosedTab()
    expect(s().session.openTabIds).toEqual([a, b, c, d, e])
    s().closeOthers(c)
    for (let i = 0; i < 4; i++) s().reopenClosedTab()
    // Each comes back right of the one before, so the two from the left follow c.
    expect(s().session.openTabIds).toEqual([c, a, b, d, e])
  })

  it('so do the tabs a fresh visit closed, the last-used one first', () => {
    const { store, s } = setup()
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((t) => filled(store, t))
    s().setActive(a)
    startOnBlankLeaf(store)
    const blank = s().session.activeTabId
    for (let i = 0; i < 4; i++) s().reopenClosedTab()
    expect(s().session.openTabIds).toEqual([blank, a, b, c, d])
  })
})

describe('app store: when a note was last edited', () => {
  const LOCK: LockedContent = { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: 'x' }

  it('a pin, Trash, Restore, tags, lock, format or font leave it; updatedAt still moves', () => {
    const { store, s } = setup()
    const id = filled(store, 'old note')
    const edited = s().notes[id].editedAt
    expect(edited).toBe(s().notes[id].updatedAt)
    for (const change of [
      () => s().togglePin(id),
      () => s().togglePin(id),
      () => s().trashNote(id),
      () => s().restoreNote(id),
      () => s().setNoteTags(id, ['work']),
      () => s().setLanguage(id, 'python'),
      () => s().toggleWrap(id),
      () => s().setNoteFont(id, 'serif'),
      () => s().setNoteFontSize(id, 20, false),
      () => s().setWordGoal(id, 500),
      () => s().applyLock(id, LOCK, 'Locked note'),
      () => s().removeLock(id, 'old note'),
    ]) {
      const before = s().notes[id].updatedAt
      change()
      // Still the clock that picks the newer copy between windows and imports.
      expect(s().notes[id].updatedAt).toBeGreaterThan(before)
      expect(s().notes[id].editedAt).toBe(edited)
    }
  })

  it('typing, renaming, a new note or copy, and typing in a locked note count as edits', () => {
    const { store, s } = setup()
    const id = filled(store, 'a')
    const justEdited = (n: Note) => expect(n.editedAt).toBe(n.updatedAt)
    s().togglePin(id)
    s().updateContent(id, 'a, and more')
    justEdited(s().notes[id])
    s().togglePin(id)
    s().renameNote(id, 'Plan')
    justEdited(s().notes[id])
    const copy = s().duplicateNote(id)
    justEdited(s().notes[copy])
    expect(s().notes[copy].editedAt).toBeGreaterThan(s().notes[id].editedAt!)
    const fresh = s().newNote({ content: 'from a template' })
    justEdited(s().notes[fresh])
    s().applyLock(id, LOCK, 'Plan')
    s().updateLocked(id, { ...LOCK, data: 'e' })
    justEdited(s().notes[id])
  })

  it('a note saved before edits were timed keeps its last change as its last edit', () => {
    // No editedAt, as saved by earlier versions.
    const old: Note = { ...newNoteDraft(500, DEFAULT_SETTINGS), content: 'from last year' }
    const store = createAppStore({ notes: { [old.id]: old } }, () => 1000)
    store.getState().togglePin(old.id)
    expect(store.getState().notes[old.id]).toMatchObject({ editedAt: 500, updatedAt: 1000 })
  })

  it('Trash and Restore, or a pin and unpin, keep a note’s place in “Last edited”', () => {
    const { store, s } = setup()
    const old = filled(store, 'old')
    const recent = filled(store, 'recent')
    const order = () => liveNotesSorted(s()).map((n) => n.id)
    s().togglePin(old)
    s().togglePin(old)
    expect(order()).toEqual([recent, old])
    s().trashNote(old)
    s().restoreNote(old)
    expect(order()).toEqual([recent, old])
    s().updateContent(old, 'old, typed in again')
    expect(order()).toEqual([old, recent])
  })
})

describe('app store: command palette text', () => {
  it('however the palette closes, it opens empty next time', () => {
    const { s } = setup()
    s().setUi({ paletteOpen: true, paletteQuery: 'spell' })
    // A command, or the phone's Back, closes it straight through the store.
    s().setUi({ paletteOpen: false })
    expect(s().ui.paletteQuery).toBe('')
  })
})

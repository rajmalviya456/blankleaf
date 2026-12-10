/**
 * Single app store: notes, the current window's session, settings and UI flags.
 *
 * Deletion contract for the persistence layer (Task 8): the store never calls the DB.
 * Persistence diffs `notes` between states. A note that disappears was either
 *  - trashed before (deletedAt set)  → purge it and write a tombstone, or
 *  - never trashed (empty untitled tab closed) → hard delete, no tombstone.
 */
import { createStore, useStore, type StoreApi } from 'zustand'
import { LOCKED_TITLE } from '../domain/locked'
import {
  CLOSED_STACK_MAX,
  DEFAULT_SETTINGS,
  EDITOR_FONT_MAX,
  EDITOR_FONT_MIN,
  emptySession,
  newNoteDraft,
  PHONE_FONT_MAX,
  PHONE_FONT_MIN,
} from '../domain/defaults'
import { lastEdited } from '../domain/edited'
import { languageMeta } from '../domain/languages'
import { plainLineBreaks } from '../domain/lineEndings'
import { displayTitle } from '../domain/title'
import { isWideNow } from '../lib/media'
import type {
  EditorFont,
  LanguageId,
  LockedContent,
  Note,
  NoteMode,
  Session,
  Settings,
  SidePanel,
  TabViewState,
} from '../domain/types'

export type SaveStatus = 'saved' | 'saving' | 'error'

export interface UiState {
  saveStatus: SaveStatus
  saveError: string | null
  paletteOpen: boolean
  settingsOpen: boolean
  renamingId: string | null
  /** Ask the editor of `noteId` to select [from, to) and scroll to it (nonce makes repeats fire). */
  reveal: { noteId: string; from: number; to: number; nonce: number } | null
  paletteMode: 'commands' | 'formats'
  /**
   * What's typed in the command palette, shared by the palette and the stand-in shown while its
   * code loads: nothing is handed over when the palette arrives, so no letter is lost.
   */
  paletteQuery: string
  shortcutsOpen: boolean
  aboutOpen: boolean
  /** Side panel shown for a moment while the mouse rests on the rail, with the panel hidden. */
  sidebarPeek: SidePanel | null
  whatsNewOpen: boolean
  /** Pinned tab whose close was requested; the tab bar asks to unpin it. */
  unpinPromptId: string | null
  /** Bumped to ask the search box to take focus. */
  focusSearch: number
  /** What's typed in Search: kept while the panel is closed, until it's cleared. */
  searchQuery: string
  /** Asks the Trash list to take focus as it shows (Show Trash); cleared once it has. */
  focusTrash: boolean
  /** The tag the notes list is filtered by, if any. */
  tagFilter: string | null
  /** The note beside the active one has keyboard focus, so the toolbar acts on it. */
  sideFocused: boolean
}

export interface AppState {
  notes: Record<string, Note>
  session: Session
  settings: Settings
  ui: UiState
}

export interface AppActions {
  newNote(partial?: Partial<Note>): string
  openNote(id: string): void
  setActive(id: string): void
  closeTab(id: string): void
  /**
   * Close these tabs together: "Reopen closed tab" brings them back in their order. With `keep`,
   * a saved note that was emptied closes like any other, instead of going to Trash.
   */
  closeTabs(ids: string[], keep?: boolean): void
  closeOthers(id: string): void
  closeToRight(id: string): void
  reopenClosedTab(): void
  moveTab(fromIndex: number, toIndex: number): void
  nextTab(dir: 1 | -1): void
  goToTab(n: number): void
  renameNote(id: string, title: string): void
  togglePin(id: string): void
  duplicateNote(id: string): string
  updateContent(id: string, content: string): void
  setNoteMode(id: string, mode: NoteMode): void
  setLanguage(id: string, lang: LanguageId): void
  toggleWrap(id: string): void
  /** Spell check on or off for every note. */
  toggleSpellcheck(): void
  setNoteTags(id: string, tags: string[]): void
  setWordGoal(id: string, goal: number | undefined): void
  /** This note's text size on laptops or phones (clamped); the Settings size clears it. */
  setNoteFontSize(id: string, size: number, phone: boolean): void
  /** This note's editor font; the Settings font (or undefined) clears it. */
  setNoteFont(id: string, font: EditorFont | undefined): void
  setSplitNote(id: string | null): void
  applyLock(id: string, locked: LockedContent, title: string): void
  updateLocked(id: string, locked: LockedContent): void
  removeLock(id: string, content: string): void
  trashNote(id: string): void
  restoreNote(id: string): void
  purgeNote(id: string): void
  emptyTrash(): void
  setViewState(id: string, vs: Partial<TabViewState>): void
  setSidebar(p: Partial<Session['sidebar']>): void
  toggleSidebar(): void
  toggleZen(): void
  updateSettings(p: Partial<Settings>): void
  setSaveStatus(s: SaveStatus, err?: string | null): void
  setUi(p: Partial<UiState>): void
  applyRemoteNote(note: Note): void
  reveal(noteId: string, from: number, to: number): void
  /** Another window deleted this note permanently. */
  removeRemoteNote(id: string): void
  /** Merge notes from an import. Existing notes keep their local rev; nothing is opened. */
  importNotes(notes: Note[]): void
  /** Markdown notes: edit → split → preview → edit. */
  cyclePreview(id: string): void
}

export type AppStore = AppState & AppActions

export const DEFAULT_VIEW_STATE: TabViewState = {
  anchor: 0,
  head: 0,
  scrollTop: 0,
  previewMode: 'edit',
}

const initialUi = (): UiState => ({
  saveStatus: 'saved',
  saveError: null,
  paletteOpen: false,
  settingsOpen: false,
  renamingId: null,
  reveal: null,
  paletteMode: 'commands',
  paletteQuery: '',
  shortcutsOpen: false,
  aboutOpen: false,
  sidebarPeek: null,
  whatsNewOpen: false,
  unpinPromptId: null,
  focusSearch: 0,
  searchQuery: '',
  focusTrash: false,
  tagFilter: null,
  sideFocused: false,
})

/** Keep pinned tabs first, preserving relative order inside each group. */
function normalizeTabs(ids: string[], notes: Record<string, Note>): string[] {
  const pinned = ids.filter((id) => notes[id]?.pinned)
  const rest = ids.filter((id) => notes[id] && !notes[id].pinned)
  return [...pinned, ...rest]
}

function isBlank(note: Note): boolean {
  return note.title === null && note.content.trim() === '' && !note.locked
}

/**
 * A new note for text that can't go into its own note, which another window saved as `current`
 * meanwhile: a conflict copy beside it, or, when that window moved it to Trash, a note of its own
 * named after this text. Null when no copy may be made: a readable copy of a note locked
 * elsewhere would undo the lock.
 */
export function copyForEdits(local: Note, current: Note): Partial<Note> | null {
  if (current.locked && !local.locked) return null
  // A locked copy is named after the locked note: the other window's title may be its text.
  const named = local.locked && !current.locked ? local : current
  const title =
    current.deletedAt !== null && local.deletedAt === null
      ? { title: local.title, titleFromText: local.titleFromText }
      : {
          title: `${displayTitle(named)} (conflict copy)`,
          // Made from the first line, it's marked so locking drops it; made from a title of the
          // note's own, it's marked as that one is.
          titleFromText: named.title?.trim() ? named.titleFromText : true,
        }
  return {
    ...title,
    content: local.content,
    mode: local.mode,
    language: local.language,
    wrap: local.wrap,
    spellcheck: local.spellcheck,
    tags: local.tags,
    wordGoal: local.wordGoal,
    fontSize: local.fontSize,
    phoneFontSize: local.phoneFontSize,
    font: local.font,
    locked: local.locked,
    pinned: false,
  }
}

/** Insert `id` right after the active tab (or at the end), then normalize. */
function insertTab(session: Session, id: string, notes: Record<string, Note>): string[] {
  const ids = session.openTabIds.filter((x) => x !== id)
  const activeIdx = session.activeTabId ? ids.indexOf(session.activeTabId) : -1
  ids.splice(activeIdx >= 0 ? activeIdx + 1 : ids.length, 0, id)
  return normalizeTabs(ids, notes)
}

export function createAppStore(
  initial?: Partial<AppState>,
  now: () => number = Date.now,
): StoreApi<AppStore> {
  return createStore<AppStore>()((set, get) => {
    /**
     * Every change moves `updatedAt`, so the newer copy wins between windows. Only a change to
     * the text or title (`edited`) moves `editedAt`, so a pin, Trash or Undo leaves the note
     * where it was in "Last edited". A note saved before `editedAt` existed keeps its last
     * change as its last edit.
     */
    const patchNote = (id: string, patch: Partial<Note>, edited = false) => {
      const note = get().notes[id]
      if (!note) return
      const at = now()
      const editedAt = edited ? at : lastEdited(note)
      set({ notes: { ...get().notes, [id]: { ...note, ...patch, updatedAt: at, editedAt } } })
    }

    /** The note beside the active one closes with its note, even if it had no tab. */
    const withoutSide = (session: Session, id: string): Session =>
      session.splitNoteId === id ? { ...session, splitNoteId: null } : session

    /** Remove a tab from the session; returns the new session (does not touch notes). */
    const withoutTab = (session: Session, id: string): Session => {
      const idx = session.openTabIds.indexOf(id)
      if (idx < 0) return session
      const openTabIds = session.openTabIds.filter((x) => x !== id)
      let activeTabId = session.activeTabId
      if (activeTabId === id) activeTabId = openTabIds[idx] ?? openTabIds[idx - 1] ?? null
      const { [id]: _drop, ...perTab } = session.perTab
      // The side note never doubles as the active one.
      const splitNoteId =
        session.splitNoteId === id || session.splitNoteId === activeTabId
          ? null
          : session.splitNoteId
      return { ...session, openTabIds, activeTabId, perTab, splitNoteId }
    }

    /** A note that's gone (or trashed) leaves its tab, the side and the closed list. */
    const withoutNote = (session: Session, id: string): Session => {
      const next = withoutSide(withoutTab(session, id), id)
      return { ...next, closedStack: next.closedStack.filter((x) => x !== id) }
    }

    const closeOne = (id: string, keep = false) => {
      const { notes, session } = get()
      const note = notes[id]
      if (!note || note.pinned || !session.openTabIds.includes(id)) return
      const next = withoutTab(session, id)
      if (isBlank(note) && !(keep && note.rev > 0)) {
        // Never saved: an unused tab, gone without a trace. Saved, then emptied: it may have
        // version history worth keeping, so it goes to Trash like any other note.
        if (note.rev > 0) {
          patchNote(id, { deletedAt: now(), pinned: false })
          set({ session: withoutNote(next, id) })
          return
        }
        const { [id]: _gone, ...rest } = notes
        set({ notes: rest, session: next })
        return
      }
      const closedStack = [...next.closedStack.filter((x) => x !== id), id].slice(-CLOSED_STACK_MAX)
      set({ session: { ...next, closedStack } })
    }

    /**
     * Close several tabs, right to left: "Reopen closed tab" opens each tab it brings back
     * right of the one before, so together they come back in their left-to-right order.
     */
    const closeMany = (ids: string[], keep = false) =>
      [...ids].reverse().forEach((id) => closeOne(id, keep))

    const openExisting = (id: string) => {
      const { notes, session } = get()
      const note = notes[id]
      if (!note || note.deletedAt !== null) return
      const openTabIds = session.openTabIds.includes(id)
        ? session.openTabIds
        : insertTab(session, id, notes)
      // Open again: it's no longer a closed tab that "Reopen closed tab" could bring back.
      const closedStack = session.closedStack.includes(id)
        ? session.closedStack.filter((x) => x !== id)
        : session.closedStack
      set({ session: { ...session, openTabIds, activeTabId: id, closedStack } })
    }

    return {
      notes: {},
      session: emptySession(),
      settings: { ...DEFAULT_SETTINGS },
      ...initial,
      ui: { ...initialUi(), ...initial?.ui },

      newNote(partial) {
        const draft: Note = { ...newNoteDraft(now(), get().settings), ...partial }
        draft.content = plainLineBreaks(draft.content)
        // Made just now (templates, copies, opened files): edited when it was made.
        draft.editedAt ??= draft.updatedAt
        const notes = { ...get().notes, [draft.id]: draft }
        const session = get().session
        set({
          notes,
          session: {
            ...session,
            openTabIds: insertTab(session, draft.id, notes),
            activeTabId: draft.id,
          },
        })
        return draft.id
      },

      openNote: openExisting,

      setActive(id) {
        const session = get().session
        if (!session.openTabIds.includes(id)) return
        // Choosing the note shown beside the active one swaps the two.
        const splitNoteId = session.splitNoteId === id ? session.activeTabId : session.splitNoteId
        set({ session: { ...session, activeTabId: id, splitNoteId } })
      },

      closeTab: (id) => closeOne(id),
      closeTabs: closeMany,

      closeOthers(id) {
        closeMany(get().session.openTabIds.filter((x) => x !== id))
        get().setActive(id)
      },

      closeToRight(id) {
        const ids = get().session.openTabIds
        const idx = ids.indexOf(id)
        if (idx < 0) return
        closeMany(ids.slice(idx + 1))
        if (!get().session.activeTabId) get().setActive(id)
      },

      reopenClosedTab() {
        const stack = [...get().session.closedStack]
        while (stack.length) {
          const id = stack.pop()!
          const note = get().notes[id]
          if (note && note.deletedAt === null && !get().session.openTabIds.includes(id)) {
            set({ session: { ...get().session, closedStack: stack } })
            openExisting(id)
            return
          }
        }
        set({ session: { ...get().session, closedStack: [] } })
      },

      moveTab(fromIndex, toIndex) {
        const { session, notes } = get()
        const ids = [...session.openTabIds]
        const id = ids[fromIndex]
        if (!id) return
        const pinnedCount = ids.filter((x) => notes[x]?.pinned).length
        const [lo, hi] = notes[id].pinned ? [0, pinnedCount - 1] : [pinnedCount, ids.length - 1]
        const target = Math.min(Math.max(toIndex, lo), hi)
        ids.splice(fromIndex, 1)
        ids.splice(target, 0, id)
        set({ session: { ...session, openTabIds: ids } })
      },

      nextTab(dir) {
        const { openTabIds, activeTabId, splitNoteId } = get().session
        // Choosing the note beside would swap the two, so going through the tabs skips it while
        // it shows. Below 900px it can't: its tab is one like any other.
        const side = isWideNow() ? splitNoteId : null
        const ids = openTabIds.filter((id) => id !== side)
        if (!ids.length) return
        const idx = activeTabId ? ids.indexOf(activeTabId) : 0
        const next = (idx + dir + ids.length) % ids.length
        get().setActive(ids[next])
      },

      goToTab(n) {
        const { openTabIds: ids, splitNoteId } = get().session
        if (!ids.length) return
        const id = ids[Math.min(Math.max(n, 1), ids.length) - 1]
        // The note beside stays beside (it's already showing), unless there's no room to show it.
        if (id !== splitNoteId || !isWideNow()) get().setActive(id)
      },

      renameNote(id, title) {
        const note = get().notes[id]
        if (!note) return
        const trimmed = title.trim()
        // Emptied, a locked note is called what it's called after a reload: its first line
        // stays sealed.
        const next = trimmed || (note.locked ? LOCKED_TITLE : null)
        // The name it had, or none when it had none: not an edit, and nothing to save.
        if (next === (note.title?.trim() || null)) return
        // Typed by the person: a title that stays when the note is locked.
        patchNote(id, { title: next, titleFromText: trimmed ? false : undefined }, true)
      },

      togglePin(id) {
        const note = get().notes[id]
        if (!note || note.deletedAt !== null) return
        patchNote(id, { pinned: !note.pinned })
        const { notes, session } = get()
        const openTabIds = session.openTabIds.includes(id)
          ? normalizeTabs(session.openTabIds, notes)
          : insertTab(session, id, notes)
        set({ session: { ...session, openTabIds } })
      },

      duplicateNote(id) {
        const src = get().notes[id]
        if (!src || src.locked) return id
        get().setActive(id)
        return get().newNote({
          content: src.content,
          mode: src.mode,
          language: src.language,
          wrap: src.wrap,
          spellcheck: src.spellcheck,
          tags: src.tags,
          wordGoal: src.wordGoal,
          fontSize: src.fontSize,
          phoneFontSize: src.phoneFontSize,
          font: src.font,
          title: `${displayTitle(src)} (copy)`,
          // Made from the first line, it's marked so locking drops it; made from a title of the
          // note's own, it's marked as that one is.
          titleFromText: src.title?.trim() ? src.titleFromText : true,
        })
      },

      updateContent(id, text) {
        const content = plainLineBreaks(text)
        const note = get().notes[id]
        // A locked note's text lives only in its encrypted data.
        if (!note || note.locked || note.content === content) return
        patchNote(id, { content }, true)
      },

      setNoteMode: (id, mode) => patchNote(id, { mode }),
      setLanguage(id, language) {
        const note = get().notes[id]
        if (!note) return
        if (language === 'auto') return patchNote(id, { language })
        const patch: Partial<Note> = {
          language,
          mode: language === 'markdown' ? 'markdown' : 'plain',
        }
        if (!get().session.perTab[id]?.wrapTouched)
          patch.wrap = languageMeta(language).kind === 'text'
        patchNote(id, patch)
      },
      toggleWrap(id) {
        const note = get().notes[id]
        if (!note) return
        patchNote(id, { wrap: !note.wrap })
        get().setViewState(id, { wrapTouched: true })
      },
      applyLock(id, locked, title) {
        const note = get().notes[id]
        if (!note) return
        // A title that's replaced takes its mark with it.
        const titleFromText = title === note.title ? note.titleFromText : undefined
        patchNote(id, { content: '', locked, title, titleFromText })
      },
      updateLocked(id, locked) {
        // Text typed in the unlocked note, sealed again.
        if (get().notes[id]?.locked) patchNote(id, { locked }, true)
      },
      removeLock(id, content) {
        const note = get().notes[id]
        if (!note?.locked) return
        patchNote(id, {
          content,
          locked: undefined,
          title: note.title === LOCKED_TITLE ? null : note.title,
        })
      },
      setSplitNote(id) {
        set({ session: { ...get().session, splitNoteId: id } })
      },
      setWordGoal(id, goal) {
        patchNote(id, { wordGoal: goal })
      },
      setNoteFontSize(id, size, phone) {
        const note = get().notes[id]
        if (!note) return
        const { settings } = get()
        const [min, max, base] = phone
          ? [PHONE_FONT_MIN, PHONE_FONT_MAX, Math.max(PHONE_FONT_MIN, settings.phoneEditorFontSize)]
          : [EDITOR_FONT_MIN, EDITOR_FONT_MAX, settings.editorFontSize]
        const v = Math.round(Math.min(max, Math.max(min, size)))
        // The same as Settings means "follow Settings", so a later change there applies here too.
        const value = v === base ? undefined : v
        const key = phone ? 'phoneFontSize' : 'fontSize'
        if (note[key] === value) return
        patchNote(id, { [key]: value })
      },
      setNoteFont(id, font) {
        const note = get().notes[id]
        if (!note) return
        const value = font === get().settings.editorFont ? undefined : font
        if (note.font !== value) patchNote(id, { font: value })
      },
      setNoteTags(id, tags) {
        if (get().notes[id]) patchNote(id, { tags: tags.length ? tags : undefined })
      },
      toggleSpellcheck() {
        get().updateSettings({ spellcheck: !get().settings.spellcheck })
      },

      trashNote(id) {
        if (!get().notes[id]) return
        patchNote(id, { deletedAt: now(), pinned: false })
        const session = withoutSide(withoutTab(get().session, id), id)
        set({
          session: { ...session, closedStack: session.closedStack.filter((x) => x !== id) },
        })
      },

      restoreNote(id) {
        if (get().notes[id]?.deletedAt != null) patchNote(id, { deletedAt: null })
      },

      purgeNote(id) {
        const notes = get().notes
        if (notes[id]?.deletedAt == null) return
        const { [id]: _gone, ...rest } = notes
        set({ notes: rest })
      },

      emptyTrash() {
        const notes = Object.fromEntries(
          Object.entries(get().notes).filter(([, n]) => n.deletedAt === null),
        )
        set({ notes })
      },

      setViewState(id, vs) {
        const session = get().session
        const current = session.perTab[id] ?? DEFAULT_VIEW_STATE
        set({ session: { ...session, perTab: { ...session.perTab, [id]: { ...current, ...vs } } } })
      },

      setSidebar(p) {
        const session = get().session
        // Opened for good, however that happens: what was only peeking is now pinned.
        const ui = p.open ? { ...get().ui, sidebarPeek: null } : get().ui
        set({ session: { ...session, sidebar: { ...session.sidebar, ...p } }, ui })
      },

      toggleSidebar() {
        get().setSidebar({ open: !get().session.sidebar.open })
      },

      toggleZen() {
        const session = get().session
        set({ session: { ...session, zen: !session.zen } })
      },

      updateSettings(p) {
        set({ settings: { ...get().settings, ...p } })
      },

      setSaveStatus(saveStatus, err = null) {
        set({ ui: { ...get().ui, saveStatus, saveError: err } })
      },

      setUi(p) {
        // However the palette closes (Escape, a command, the phone's Back), it opens empty.
        const closed = p.paletteOpen === false && { paletteQuery: '' }
        set({ ui: { ...get().ui, ...p, ...closed } })
      },

      importNotes(incoming) {
        if (!incoming.length) return
        const notes = { ...get().notes }
        let session = get().session
        for (const n of incoming) {
          const current = notes[n.id]
          // A note already here keeps its pin; imported ones arrive unpinned, and a note in
          // Trash is never pinned (as when it is trashed here).
          // A live pad's link belongs to this browser's pad row, so an imported note is plain
          // (one already here keeps its own link).
          const { pad: _pad, ...plain } = n
          notes[n.id] = {
            ...plain,
            ...(current?.pad ? { pad: current.pad } : {}),
            content: plainLineBreaks(n.content),
            pinned: n.deletedAt === null && (current?.pinned ?? false),
            rev: current ? current.rev : 0,
          }
          if (n.deletedAt !== null) session = withoutNote(session, n.id)
        }
        set({
          notes,
          session: { ...session, openTabIds: normalizeTabs(session.openTabIds, notes) },
        })
      },

      cyclePreview(id) {
        if (get().notes[id]?.mode !== 'markdown') return
        const order = ['edit', 'split', 'preview'] as const
        const current = get().session.perTab[id]?.previewMode ?? 'edit'
        get().setViewState(id, { previewMode: order[(order.indexOf(current) + 1) % order.length] })
      },

      removeRemoteNote(id) {
        if (!get().notes[id]) return
        const { [id]: _gone, ...rest } = get().notes
        set({ notes: rest, session: withoutNote(get().session, id) })
      },

      reveal(noteId, from, to) {
        const nonce = (get().ui.reveal?.nonce ?? 0) + 1
        set({ ui: { ...get().ui, reveal: { noteId, from, to, nonce } } })
        get().setViewState(noteId, { anchor: from, head: to })
      },

      applyRemoteNote(note) {
        const notes = { ...get().notes, [note.id]: note }
        let session = get().session
        if (note.deletedAt !== null) session = withoutNote(session, note.id)
        else if (note.pinned && !session.openTabIds.includes(note.id))
          // A pinned note is a tab in every window: pinned in another one, or back from Trash
          // there with its pin, it gets its tab here too, after the other pinned ones.
          session = {
            ...session,
            openTabIds: [...session.openTabIds, note.id],
            activeTabId: session.activeTabId ?? note.id,
          }
        set({
          notes,
          session: { ...session, openTabIds: normalizeTabs(session.openTabIds, notes) },
        })
      },
    }
  })
}

// --- Singleton binding for React ------------------------------------------------

let appStore: StoreApi<AppStore> | null = null

export function initStore(store: StoreApi<AppStore>): StoreApi<AppStore> {
  appStore = store
  return store
}

export function getStore(): StoreApi<AppStore> {
  if (!appStore) appStore = createAppStore()
  return appStore
}

export function useAppStore<T>(selector: (s: AppStore) => T): T {
  return useStore(getStore(), selector)
}

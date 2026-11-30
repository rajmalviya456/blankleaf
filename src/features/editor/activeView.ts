/** The mounted editor for the active note, so the toolbar can act on it and read its state. */
import type { EditorView } from '@codemirror/view'
import { useCallback, useSyncExternalStore } from 'react'

let current: EditorView | null = null
/** The main editor: it takes over again when the side note's editor goes away. */
let main: EditorView | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((cb) => cb())

export function setActiveView(view: EditorView | null): void {
  current = view
  notify()
}

/** Register the main editor, which the toolbar follows unless the side note has focus. */
export function setMainView(view: EditorView): void {
  main = view
  setActiveView(view)
}

/** Clear only if `view` is still the registered one (a newer editor may have replaced it). */
export function releaseActiveView(view: EditorView): void {
  if (main === view) main = null
  if (current === view) setActiveView(main)
}

/** Call after the active editor's state changes so derived values (undo depth…) refresh. */
export function activeViewUpdated(view: EditorView): void {
  if (view === current) notify()
}

export const getActiveView = (): EditorView | null => current

/**
 * A tab the arrow keys just moved focus to. The note it opens leaves the focus there, so the
 * arrows keep going along the tabs (WAI-ARIA tabs); every other way of opening a note puts the
 * cursor in it, ready to type.
 */
let arrowedTab: Element | null = null
let letGo: (() => void) | null = null

export function keepFocusOnTab(tab: Element | null): void {
  letGo?.()
  arrowedTab = tab
  if (!tab) return
  // Only for the note this switch opens, however late it draws (a locked note's lock screen
  // loads the first time one is shown): until the next key or click, or focus leaves the tab.
  // This key has already passed the window, so only the next one ends it.
  const done = () => {
    window.removeEventListener('keydown', done, true)
    window.removeEventListener('pointerdown', done, true)
    tab.removeEventListener('focusout', done)
    if (arrowedTab === tab) arrowedTab = null
    letGo = null
  }
  window.addEventListener('keydown', done, true)
  window.addEventListener('pointerdown', done, true)
  tab.addEventListener('focusout', done)
  letGo = done
}

export const focusStaysOnTab = (): boolean =>
  arrowedTab !== null && document.activeElement === arrowedTab

/** Each note's mounted editor, so work aimed at a note (voice typing) survives a redraw. */
const byNote = new Map<string, EditorView>()

export function registerNoteView(noteId: string, view: EditorView): void {
  byNote.set(noteId, view)
}

export function unregisterNoteView(noteId: string, view: EditorView): void {
  if (byNote.get(noteId) === view) byNote.delete(noteId)
}

export const viewForNote = (noteId: string): EditorView | null => byNote.get(noteId) ?? null

/** The note an editor belongs to. */
export function noteForView(view: EditorView): string | null {
  for (const [id, v] of byNote) if (v === view) return id
  return null
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useActiveView(): EditorView | null {
  return useSyncExternalStore(subscribe, () => current)
}

/**
 * A value derived from the active editor, re-read on every editor update. Return a primitive
 * so React skips re-rendering when it hasn't changed.
 */
export function useActiveViewValue<T>(read: (view: EditorView | null) => T): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const snapshot = useCallback(() => read(current), [])
  return useSyncExternalStore(subscribe, snapshot)
}

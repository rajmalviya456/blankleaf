import { language } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { useEffect } from 'react'
import { noteForView } from '../features/editor/activeView'
import { hasComments } from '../features/editor/languages'
import { LOCKED_PRINT_HINT, watchBrowserPrint } from '../features/print/browserPrint'
import { composing } from '../lib/ime'
import { platform } from '../lib/platform'
import { isPrintKey, isStandalone, matchShortcut } from '../lib/shortcuts'
import { editingNote } from '../store/selectors'
import { getStore, type AppState } from '../store/store'
import { toast } from '../ui/toast'
import { COMMANDS, commandEnabled } from './registry'

/**
 * The key went to the editor of a note written as code that has comments (the main note or the
 * side one). In JSON or Diff, Cmd/Ctrl+/ has no line to comment out, so it opens Shortcuts.
 */
function typingInCode(e: KeyboardEvent, state: AppState): boolean {
  const el = e.target instanceof Element ? e.target.closest('.cm-editor') : null
  if (!(el instanceof HTMLElement)) return false
  const view = EditorView.findFromDOM(el)
  const id = (view && noteForView(view)) ?? state.session.activeTabId
  const lang = id ? state.notes[id]?.language : undefined
  return !!lang && hasComments(lang)
}

/** The key went to an editor showing Markdown (main or side note). */
function typingInMarkdown(e: KeyboardEvent): boolean {
  // The text itself, not the find box (which sits inside the editor too).
  const el =
    e.target instanceof Element && e.target.closest('.cm-content')
      ? e.target.closest('.cm-editor')
      : null
  if (!(el instanceof HTMLElement)) return false
  return EditorView.findFromDOM(el)?.state.facet(language)?.name === 'markdown'
}

/**
 * Keys the browser never gets, even while their command is off: its own Save Page works on the
 * whole app, an unlocked note's text included, and the app's Print draws formulas, diagrams and
 * pictures before printing (the browser's can't wait for them). Each has a hint for a locked note.
 */
const KEPT_FROM_BROWSER: Record<string, string> = {
  'note.print': LOCKED_PRINT_HINT,
  'note.export': 'This note is locked. Remove the lock to save it as a file.',
}

/** A key an input method (Japanese, Chinese…) is using to compose text. */
const imeKey = (e: KeyboardEvent) => composing({ nativeEvent: e, keyCode: e.keyCode })

/** A dialog (Settings, Share, the palette…) is open over the notes. */
function dialogOpen(): boolean {
  return !!document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  )
}

/**
 * Listens for command shortcuts on the whole window (capture phase, so they work while the
 * editor has focus). Only a matching key is consumed; all other typing passes through.
 */
export function useGlobalShortcuts(): void {
  // The browser's own Print, from its menu as from its keys: the note, never the app.
  useEffect(() => watchBrowserPrint(), [])
  useEffect(() => {
    const p = platform()
    const onKeyDown = (e: KeyboardEvent) => {
      // Keys an input method is using (Japanese, Chinese…) are left to it.
      if (imeKey(e)) return
      const store = getStore()
      const state = store.getState()
      for (const cmd of COMMANDS) {
        const hit = cmd.shortcuts.some(
          (s) =>
            matchShortcut(e, s, p) &&
            (!s.standaloneOnly || isStandalone()) &&
            !(s.yieldsToCode && typingInCode(e, state)) &&
            !(s.yieldsToMarkdown && typingInMarkdown(e)),
        )
        if (!hit) continue
        // Held down, a key repeats: its command runs once, but the repeats are kept from the
        // browser (its Save Page, Firefox's Ctrl+K and Ctrl+B) and from what has focus now.
        if (e.repeat) {
          e.preventDefault()
          e.stopPropagation()
          return
        }
        const lockedHint = KEPT_FROM_BROWSER[cmd.id]
        if (lockedHint) e.preventDefault()
        // Behind a dialog only the palette key works (it toggles the palette itself).
        if (cmd.id !== 'palette.open' && dialogOpen()) return
        if (!commandEnabled(cmd, state)) {
          if (lockedHint && editingNote(state)?.locked) toast(lockedHint)
          return
        }
        e.preventDefault()
        e.stopPropagation()
        cmd.run({ store })
        return
      }
      // The browser's other print keys (Ctrl+Shift+P, ⌥⌘P: the system's dialog) are left to it,
      // as its print shows only the note, but kept from it for a locked note, as Ctrl/⌘+P is.
      if (isPrintKey(e, p) && editingNote(state)?.locked) {
        e.preventDefault()
        if (!e.repeat && !dialogOpen()) toast(KEPT_FROM_BROWSER['note.print'])
      }
    }
    // Escape leaves zen mode — in the bubble phase, so the editor's own Escape
    // (closing its search panel) wins when it handles the key. Not one that cancels what an
    // input method is composing: that's the input method's.
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || imeKey(e)) return
      const s = getStore().getState()
      if (s.session.zen && !s.ui.paletteOpen && !s.ui.settingsOpen && !s.ui.shortcutsOpen)
        s.toggleZen()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keydown', onEscape)
    }
  }, [])
}

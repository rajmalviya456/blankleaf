import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'

/** CodeMirror theme that only reads Calm CSS variables, so light/dark switch for free. */
const calmTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--fg)',
    backgroundColor: 'var(--bg)',
    fontSize: 'var(--editor-font-size)',
  },
  '&.cm-focused': { outline: 'none' },
  // The note's font, set where the editor is shown; the default editor font where nothing is.
  '.cm-scroller': {
    fontFamily: 'var(--editor-font, var(--font-mono))',
    lineHeight: 'var(--editor-line-height)',
    overflow: 'auto',
  },
  // --np-find-space: room above the first line while the find widget floats over the text.
  '.cm-content': {
    padding: 'calc(14px + var(--np-find-space, 0px)) 0 40vh',
    caretColor: 'var(--accent)',
  },
  '.cm-line': { padding: '0 18px 0 14px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--selection)',
  },
  // Only the editor with the cursor looks active: with two notes side by side, the other
  // one's highlighted line and selection would make it look like the one being edited.
  '.cm-selectionBackground': { backgroundColor: 'var(--bg-hover)' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine': { backgroundColor: 'var(--accent-soft)' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg)',
    color: 'var(--fg-faint)',
    border: 'none',
    paddingLeft: '6px',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--accent-soft)' },
  // Find matches: warm and clearly different from the blue text selection.
  '.cm-searchMatch': {
    backgroundColor: 'var(--find-match)',
    borderRadius: '2px',
    boxShadow: '0 0 0 1px var(--find-match-ring)',
  },
  '.cm-searchMatch.cm-searchMatch-selected': {
    backgroundColor: 'var(--find-current)',
    boxShadow: '0 0 0 1px var(--find-current-ring)',
  },
  // The find widget floats over the top-right corner instead of pushing text down. Its box
  // spans this note (less a gutter each side), so the widget can't spill over the note beside
  // it: it sits at the box's right and, in a narrow note, wraps to fit (index.css). Clicks
  // beside it go through to the text.
  '.cm-panels': { backgroundColor: 'transparent', color: 'var(--fg)' },
  '.cm-panels.cm-panels-top': {
    position: 'absolute',
    top: '10px',
    right: '18px',
    left: '8px',
    border: 'none',
    zIndex: '20',
    pointerEvents: 'none',
    containerType: 'inline-size',
  },
  // Tooltips (a JSON error, say) and the … of folded code in the app's colours: CodeMirror's own
  // are light grey, in either theme.
  '.cm-tooltip': {
    border: '1px solid var(--border)',
    backgroundColor: 'var(--bg-elev)',
    color: 'var(--fg)',
  },
  '.cm-foldPlaceholder': {
    border: '1px solid var(--border)',
    backgroundColor: 'var(--bg-sunken)',
    color: 'var(--fg-muted)',
  },
})

const isDark = () => document.documentElement.dataset.theme === 'dark'
const setDark = StateEffect.define<boolean>()

/** Whether the app is in its dark theme, for CodeMirror's parts that look different in each. */
const darkMode = StateField.define<boolean>({
  create: isDark,
  update(dark, tr) {
    let now = dark
    for (const e of tr.effects) if (e.is(setDark)) now = e.value
    return now
  },
  provide: (f) => EditorView.darkTheme.from(f),
})

/** Keeps that up to date when the theme changes (Settings, or the system's). */
const followTheme = ViewPlugin.define((view) => {
  const observer = new MutationObserver(() => {
    if (isDark() !== view.state.field(darkMode)) view.dispatch({ effects: setDark.of(isDark()) })
  })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return { destroy: () => observer.disconnect() }
})

export const calmEditorTheme: Extension = [calmTheme, darkMode, followTheme]

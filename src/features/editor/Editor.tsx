import CodeMirror, { ExternalChange, type ViewUpdate } from '@uiw/react-codemirror'
import type { EditorView } from '@codemirror/view'
import { EditorState, type Extension, Transaction } from '@codemirror/state'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { isLargeDoc, languageMeta } from '../../domain/languages'
import { detectStore } from './detectStore'
import { noteLinks } from '../links/linkEditor'
import { useSpellCheck } from '../spell/useSpellCheck'
import { calmSyntax } from './highlight'
import { longSentences } from '../readability/longSentences'
import { readabilityStore } from '../readability/readabilityStore'
import { useStore } from 'zustand'
import { columnRuler } from './ruler'
import { focusMode, typewriter } from './writingModes'
import { loadLanguage } from './languages'
import type { LanguageId } from '../../domain/types'
import { getStore, useAppStore } from '../../store/store'
import { calmEditorTheme } from './theme'
import { useEditorExtensions } from './useEditorExtensions'
import { editorFontStack } from '../../domain/defaults'
import { useNoteFont } from './useNoteFont'
import { useNoteFontSize } from './useNoteFontSize'
import {
  activeViewUpdated,
  focusStaysOnTab,
  registerNoteView,
  releaseActiveView,
  setActiveView,
  setMainView,
  unregisterNoteView,
} from './activeView'
import { rememberState, restoreHistory } from './historyCache'
import { rememberRanges } from './selectedRanges'
import { smallestEdit } from './smallestEdit'
import { usePadCollab } from '../pad/padCollab'

/**
 * A read-only note takes no edits from the person: CodeMirror's read-only setting stops typing,
 * but not commands that change the text themselves (ticking a box, a shortcut). Changes from
 * outside (the note changed elsewhere, the pad's text arriving) carry no user event and go in.
 */
const refuseUserEdits = EditorState.transactionFilter.of((tr) =>
  tr.docChanged && tr.annotation(Transaction.userEvent) !== undefined ? [] : tr,
)

/** Loads the CodeMirror language for a format (lazy). Null while loading or when large. */
function useLanguageExtension(lang: LanguageId, large: boolean): Extension | null {
  const [loaded, setLoaded] = useState<{ lang: LanguageId; ext: Extension | null } | null>(null)
  useEffect(() => {
    if (large) return
    let alive = true
    void loadLanguage(lang).then((ext) => alive && setLoaded({ lang, ext }))
    return () => {
      alive = false
    }
  }, [lang, large])
  return !large && loaded?.lang === lang ? loaded.ext : null
}

/** "Formatted while you type", loaded the first time a Markdown note needs it. */
function useLiveMarkdown(enabled: boolean): Extension | null {
  const [ext, setExt] = useState<Extension | null>(null)
  useEffect(() => {
    if (!enabled || ext) return
    let alive = true
    void import('./liveMarkdown').then((m) => alive && setExt(m.liveMarkdown))
    return () => {
      alive = false
    }
  }, [enabled, ext])
  return enabled ? ext : null
}

/** While a note's format is 'auto', guess it from the content and save the guess. */
function useAutoDetect(noteId: string, lang: LanguageId, content: string) {
  const deferred = useDeferredValue(content)
  useEffect(() => {
    if (lang !== 'auto' || deferred.trim().length < 8) return
    let current = true
    // The detector downloads the first time a note needs it, not at start-up.
    import('../../domain/detectLanguage').then(
      ({ detectLanguage }) => {
        if (!current) return
        // A Markdown note's list of "milk: 2" items is still Markdown, not YAML.
        const markdown = getStore().getState().notes[noteId]?.mode === 'markdown'
        const guess = detectLanguage(deferred, markdown)
        if (guess !== 'plaintext') detectStore.getState().guessed(noteId, guess)
      },
      (e: unknown) => console.error('Blankleaf: couldn’t load format detection', e),
    )
    return () => {
      current = false
    }
  }, [noteId, lang, deferred])
}

/**
 * Whether a note just shown may take the focus, ready to type: from nothing, from a note (the
 * one it replaces, or the one beside), from what opened it (a tab, New note, a note in a list)
 * or from a dialog on its way out (the palette that opened it). Not from a dialog or menu still
 * open over it (the layout changed under it), from the Edit/Split/Preview switch that chose its
 * view (a radio group keeps the focus), nor from a tab the arrow keys moved to.
 */
function mayTakeFocus(): boolean {
  const now = document.activeElement
  if (!now || now === document.body || now.closest('.cm-editor')) return true
  if (focusStaysOnTab() || now.getAttribute('role') === 'radio') return false
  const layer = now.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
  return !layer || layer.getAttribute('data-state') === 'closed'
}

/**
 * CodeMirror bound to one note. Mount with `key={noteId}` so each tab gets a fresh
 * view whose selection and scroll are restored from the session. A `side` editor (the note
 * shown beside the active one) leaves the toolbar and keyboard focus with the main editor.
 */
export function Editor({ noteId, side = false }: { noteId: string; side?: boolean }) {
  const content = useAppStore((s) => s.notes[noteId]?.content ?? '')
  const wrap = useAppStore((s) => s.notes[noteId]?.wrap ?? true)
  const spellcheck = useAppStore((s) => s.settings.spellcheck)
  const lang = useAppStore((s) => s.notes[noteId]?.language ?? 'auto')
  // A Markdown note whose format is still being detected ("Markdown (auto)") edits as Markdown.
  const markdownAuto = useAppStore(
    (s) => s.notes[noteId]?.mode === 'markdown' && s.notes[noteId]?.language === 'auto',
  )
  const editLang: LanguageId = markdownAuto ? 'markdown' : lang
  const settings = useAppStore((s) => s.settings)
  const zen = useAppStore((s) => s.session.zen)
  const large = isLargeDoc(content.length)
  const fontSize = useNoteFontSize(noteId)
  const font = useNoteFont(noteId)
  // A live pad note is edited through its pad (features/pad): the pad's text, everyone's
  // cursors, and an undo of one's own edits. Until the pad is running here it waits, read-only,
  // so nothing typed meanwhile is lost. A guest's copy of a closed or left pad stays read-only.
  const pad = useAppStore((s) => s.notes[noteId]?.pad)
  const padLive = pad?.state === 'live'
  const collab = usePadCollab(noteId, padLive)
  const readOnly = (padLive && !collab) || (pad?.role === 'guest' && pad.state !== 'live')
  const base = useEditorExtensions({
    wrap,
    collab,
    // Zen: just the words, no line numbers or highlighted line.
    settings: {
      ...settings,
      editorFontSize: fontSize,
      editorFont: font,
      lineNumbers: settings.lineNumbers && !zen,
      highlightActiveLine: settings.highlightActiveLine && !zen,
    },
    large,
  })
  const langExt = useLanguageExtension(editLang, large)
  const live = useLiveMarkdown(
    editLang === 'markdown' && settings.liveMarkdown && !large && !!langExt,
  )
  const links = useMemo(() => noteLinks(noteId), [noteId])
  const longOn = useStore(readabilityStore, (r) => r.highlight && r.noteId === noteId)
  const rulerAt = languageMeta(lang).kind === 'code' ? settings.codeRuler : 0
  const ruler = useMemo(() => (rulerAt ? columnRuler(rulerAt) : null), [rulerAt])
  // Prose only (plain text, Markdown): code, data and logs are spelled that way on purpose.
  const spell = useSpellCheck(spellcheck && !large && languageMeta(lang).kind === 'text')
  const extensions = useMemo(() => {
    const ext = [...base, links]
    if (spell) ext.push(spell)
    if (longOn) ext.push(longSentences)
    if (ruler) ext.push(ruler)
    if (live) ext.push(live)
    if (settings.typewriter) ext.push(typewriter)
    if (settings.focusMode) ext.push(focusMode)
    if (readOnly) ext.push(refuseUserEdits)
    return langExt ? [...ext, langExt, calmSyntax] : ext
  }, [
    base,
    links,
    spell,
    ruler,
    longOn,
    langExt,
    live,
    settings.typewriter,
    settings.focusMode,
    readOnly,
  ])
  useAutoDetect(noteId, lang, content)
  const scrollCleanup = useRef<() => void>(() => {})
  const viewRef = useRef<EditorView | null>(null)
  // Undo history from this note's previous editor, if the text hasn't changed since. Not for a
  // live pad, whose undo is the pad's.
  const [initialState] = useState(() =>
    getStore().getState().notes[noteId]?.pad?.state === 'live'
      ? undefined
      : restoreHistory(noteId, content),
  )
  // CodeMirror would swap in the whole text whenever `value` changes, sending the cursor and
  // scroll back to the top: it gets the text it starts with, and later changes come in below.
  const [initialContent] = useState(content)
  const reveal = useAppStore((s) => (s.ui.reveal?.noteId === noteId ? s.ui.reveal : null))

  // A change made elsewhere (a box ticked in the preview, a version restored, another window)
  // goes in as just the part that changed, so the cursor, selection and scroll stay with the
  // words around them. The editor's own typing is in the store already: nothing to change.
  // A live pad's text comes from the pad itself, through `collab`.
  useEffect(() => {
    const view = viewRef.current
    const next = getStore().getState().notes[noteId]?.content
    if (!view || next === undefined || collab) return
    const edit = smallestEdit(view.state.doc.toString(), next)
    // Marked as from outside, so it isn't saved back as typing.
    if (edit) view.dispatch({ changes: edit, annotations: ExternalChange.of(true) })
  }, [noteId, content, collab])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !reveal) return
    const len = view.state.doc.length
    const clamp = (n: number) => Math.max(0, Math.min(n, len))
    view.dispatch({
      selection: { anchor: clamp(reveal.from), head: clamp(reveal.to) },
      scrollIntoView: true,
    })
    view.focus()
  }, [reveal])

  const s = () => getStore().getState()

  const onCreateEditor = useCallback(
    (view: EditorView) => {
      viewRef.current = view
      registerNoteView(noteId, view)
      if (side) {
        // The toolbar follows whichever note you're working in.
        view.contentDOM.addEventListener('focusin', () => {
          setActiveView(view)
          getStore().getState().setUi({ sideFocused: true })
        })
      } else {
        setMainView(view)
        view.contentDOM.addEventListener('focusin', () => {
          setActiveView(view)
          getStore().getState().setUi({ sideFocused: false })
        })
      }
      const saved = s().session.perTab[noteId]
      if (saved) {
        const len = view.state.doc.length
        const clamp = (n: number) => Math.max(0, Math.min(n, len))
        // Opened at a search match: show the match, not where the note was scrolled before.
        const revealing = getStore().getState().ui.reveal?.noteId === noteId
        view.dispatch({
          selection: { anchor: clamp(saved.anchor), head: clamp(saved.head) },
          scrollIntoView: saved.scrollTop === 0 || revealing,
        })
        if (saved.scrollTop && !revealing)
          requestAnimationFrame(() => {
            view.scrollDOM.scrollTop = saved.scrollTop
            // Drawn again with the on-screen keyboard up (the phone turned, swapping layouts):
            // the note is a new height now, so bring the cursor line back above the keyboard.
            const kb = parseFloat(document.documentElement.style.getPropertyValue('--kb'))
            if (kb > 0 && view.hasFocus) view.dispatch({ scrollIntoView: true })
          })
      }
      let raf = 0
      const onScroll = () => {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(() =>
          s().setViewState(noteId, { scrollTop: Math.round(view.scrollDOM.scrollTop) }),
        )
      }
      view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
      scrollCleanup.current = () => {
        cancelAnimationFrame(raf)
        view.scrollDOM.removeEventListener('scroll', onScroll)
      }
      // The main note takes the cursor, ready to type; the side note only if it had it (back
      // from preview). Focus that something else keeps stays there (see mayTakeFocus).
      if (mayTakeFocus() && (!side || getStore().getState().ui.sideFocused)) view.focus()
    },
    [noteId, side],
  )

  useEffect(
    () => () => {
      scrollCleanup.current()
      if (viewRef.current) {
        releaseActiveView(viewRef.current)
        unregisterNoteView(noteId, viewRef.current)
      }
    },
    [side, noteId],
  )

  // A live pad's text reaches the note from the pad (features/pad/noteMirror), never from here.
  const bound = useRef(collab)
  useEffect(() => {
    bound.current = collab
  }, [collab])
  const onChange = useCallback(
    (value: string) => {
      if (!bound.current) s().updateContent(noteId, value)
    },
    [noteId],
  )

  const onUpdate = useCallback(
    (u: ViewUpdate) => {
      if (u.docChanged || u.transactions.length) {
        activeViewUpdated(u.view)
        rememberState(noteId, u.state)
      }
      // A change made elsewhere moves the cursor along with the text without setting it.
      if (!u.selectionSet && !u.docChanged) return
      const { anchor, head } = u.state.selection.main
      const prev = s().session.perTab[noteId]
      if (prev?.anchor !== anchor || prev?.head !== head) s().setViewState(noteId, { anchor, head })
      // The session keeps the main range; the status bar counts them all (Cmd+D adds more).
      rememberRanges(noteId, u.state.selection)
    },
    [noteId],
  )

  return (
    <CodeMirror
      value={initialContent}
      initialState={initialState as Parameters<typeof CodeMirror>[0]['initialState']}
      onChange={onChange}
      onUpdate={onUpdate}
      onCreateEditor={onCreateEditor}
      extensions={extensions}
      readOnly={readOnly}
      theme={calmEditorTheme}
      basicSetup={false}
      height="100%"
      className="h-full min-h-0 flex-1"
      style={
        {
          '--editor-font': editorFontStack(font),
        } as React.CSSProperties
      }
    />
  )
}

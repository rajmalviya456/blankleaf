import { LockKeyhole, Plus, X } from 'lucide-react'
import { displayTitle } from '../../domain/title'
import { useIsWide } from '../../lib/media'
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { CodeLoadError, failedTry, lazyCode, reloadApp } from '../lazyCode'
import { useCalmValue } from '../../lib/useCalmValue'
import { canChunk } from '../../features/editor/previewChunks'
import { toggleTaskAt } from '../../features/checklist/taskToggle'
import { DetectChip } from '../../features/editor/DetectChip'
import { rememberChange } from '../../features/editor/historyCache'
import { PreviewBoundary } from '../../features/editor/PreviewBoundary'
import { openLink } from '../../features/links/openLink'
import { Editor } from '../../features/editor/Editor'
import { Toolbar } from '../../features/toolbar/Toolbar'
import { ReadabilityLoader } from '../../features/readability/ReadabilityLoader'
import { OutlinePanel } from '../../features/outline/OutlinePanel'
import { SampleHint } from '../../features/sample/SampleHint'
import { VoiceStatus } from '../../features/voice/VoiceStatus'
import { useNoteFontSize } from '../../features/editor/useNoteFontSize'
import { countMatches, findMatches, fold } from '../../features/sidebar/search'
import { getStore, useAppStore } from '../../store/store'
import { PAD_COPY_READ_ONLY, usePadAllowsEdits } from '../../features/pad/padCollab'
import { TaskHint } from '../../features/editor/taskHint'
import {
  PadAnnouncerLoader,
  PadBannerLoader,
  PadStatusLoader,
} from '../../features/pad/PadUiLoader'

// The lock screen loads when a locked note is first shown.
const LockScreen = lazyCode(() =>
  import('../../features/lock/LockedNote').then((m) => m.LockedNote),
)
// Markdown rendering is only needed for markdown notes in split/preview, so load it on demand.
const MarkdownPreview = lazy(() =>
  import('../../features/editor/MarkdownPreview').then((m) => ({ default: m.MarkdownPreview })),
)
const ChunkedPreview = lazy(() =>
  import('../../features/editor/MarkdownPreview').then((m) => ({ default: m.ChunkedPreview })),
)
/** Above this size the preview is drawn in chunks (see previewChunks). */
const CHUNKED_CHARS = 20_000
/**
 * Below this size the preview keeps up with every keystroke. A longer note takes long enough to
 * draw that typing would stutter: it's drawn again once typing pauses.
 */
const INSTANT_PREVIEW_CHARS = 4_000

function Preview({ source, noteId }: { source: string; noteId: string }) {
  // A tick applies to the note's latest text, so quick ticks in a row all count. If typing has
  // moved the item, nothing matches at that offset and the text is left alone.
  const onToggleTask = useCallback(
    (offset: number) => {
      const s = getStore().getState()
      const content = s.notes[noteId]?.content
      if (content === undefined) return
      const next = toggleTaskAt(content, offset)
      if (next === content) return
      // Undo in the editor takes the tick back, even if the editor is closed meanwhile.
      rememberChange(noteId, content, next)
      s.updateContent(noteId, next)
    },
    [noteId],
  )
  // A guest's copy of an ended pad is read-only; a live pad's boxes wait until it runs here.
  const pad = useAppStore((s) => s.notes[noteId]?.pad)
  const editable = usePadAllowsEdits(noteId, pad)
  const toggle = editable ? onToggleTask : undefined
  const padLive = pad?.state === 'live'
  const hintId = useId()
  const fontSize = useNoteFontSize(noteId)
  const chunked = source.length > CHUNKED_CHARS && canChunk(source)
  // Once drawn whole, a note that grows past the limit is drawn in chunks in the same place.
  const [drawnWhole, setDrawnWhole] = useState(!chunked)
  if (!chunked && !drawnWhole) setDrawnWhole(true)
  return (
    <Suspense fallback={<div className="p-6 text-ui-12 text-fg-faint">Rendering…</div>}>
      <div style={{ '--editor-font-size': `${fontSize}px` } as React.CSSProperties}>
        {!editable && (
          <span id={hintId} className="sr-only">
            {padLive ? 'Waiting for the live pad to connect in this tab.' : PAD_COPY_READ_ONLY}
          </span>
        )}
        <TaskHint.Provider value={editable ? null : hintId}>
          <PreviewBoundary source={source}>
            {chunked ? (
              <ChunkedPreview
                source={source}
                onToggleTask={toggle}
                onOpenNote={openLink}
                inPlace={drawnWhole}
              />
            ) : (
              <MarkdownPreview source={source} onToggleTask={toggle} onOpenNote={openLink} />
            )}
          </PreviewBoundary>
        </TaskHint.Provider>
      </div>
    </Suspense>
  )
}

/**
 * Text in the preview that isn't the note's words on the page: a drawing's insides (its styles
 * too), a formula's hidden copy and source, words only for screen readers, and messages.
 */
const NOT_SHOWN = [
  'svg, style, script, annotation, .katex-mathml',
  '.sr-only, [hidden], .md-diagram-error, .md-math-error',
].join(', ')

/** Where the folded words `q` show in the rendered note under `root` (the `nth` time). */
function rangeInPreview(root: HTMLElement, q: string, nth: number): Range | null {
  // The note itself, not the "Rendering…" shown while it loads.
  const preview = root.querySelector('article')
  if (!preview) return null
  const nodes: Text[] = []
  const walker = document.createTreeWalker(
    preview,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) =>
        node.nodeType === Node.TEXT_NODE
          ? NodeFilter.FILTER_ACCEPT
          : (node as Element).matches(NOT_SHOWN)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP,
    },
  )
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
  const hits = findMatches(nodes.map((t) => t.data).join(''), q, nth + 1)
  const hit = hits[Math.min(nth, hits.length - 1)]
  if (!hit) return null
  const range = document.createRange()
  let at = 0
  for (const node of nodes) {
    const end = at + node.data.length
    if (hit[0] >= at && hit[0] < end) range.setStart(node, hit[0] - at)
    if (hit[1] > at && hit[1] <= end) {
      range.setEnd(node, hit[1] - at)
      break
    }
    at = end
  }
  return range
}

/**
 * The preview's scroller: a stop for the keyboard, so a preview with no links can still be
 * scrolled. Shown in place of the editor, it takes the focus the editor had.
 */
function PreviewPane({
  noteId,
  side,
  replacesEditor = false,
  className,
  children,
}: {
  noteId: string
  side: boolean
  replacesEditor?: boolean
  className: string
  children: ReactNode
}) {
  const title = useAppStore((s) => {
    const note = s.notes[noteId]
    return note ? displayTitle(note) : ''
  })
  const pane = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!replacesEditor) return
    // Only from the editor it replaces (gone now, which leaves focus on the page), from nowhere
    // or from the palette that switched it (on its way out): focus anywhere else stays put.
    const now = document.activeElement
    const free =
      !now || now === document.body || !!now.closest('[role="dialog"][data-state="closed"]')
    // The side note's preview only if the side note had the cursor.
    if (free && (!side || getStore().getState().ui.sideFocused))
      pane.current?.focus({ preventScroll: true })
  }, [replacesEditor, side])

  // A search result opened in a note shown as Preview: there's no editor to take the request,
  // so the preview scrolls the match to the middle and selects it, once it's drawn. This comes
  // after the focus moves in (above), which would drop the selection.
  const reveal = useAppStore((s) =>
    replacesEditor && s.ui.reveal?.noteId === noteId ? s.ui.reveal : null,
  )
  useEffect(() => {
    const root = pane.current
    if (!root || !reveal) return
    const content = getStore().getState().notes[noteId]?.content ?? ''
    const q = fold(content.slice(reveal.from, reveal.to))
    if (!q) return
    // The same words can be in the note more than once: show them where they were found.
    const nth = countMatches(fold(content.slice(0, reveal.from)), q)
    const show = () => {
      const range = rangeInPreview(root, q, nth)
      if (!range) return
      const box = range.getBoundingClientRect()
      const top = box.top - root.getBoundingClientRect().top
      root.scrollTop += top - (root.clientHeight - box.height) / 2
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      finish()
    }
    // Used up, shown or not: left behind, it would jump there again the next time.
    const finish = () => {
      watcher.disconnect()
      clearTimeout(giveUp)
      const s = getStore().getState()
      if (s.ui.reveal === reveal) s.setUi({ reveal: null })
    }
    // The preview may still be loading or drawing: look again as it changes, for a while.
    const watcher = new MutationObserver(show)
    const giveUp = setTimeout(finish, 5000)
    watcher.observe(root, { childList: true, subtree: true, characterData: true })
    show()
    return () => {
      watcher.disconnect()
      clearTimeout(giveUp)
    }
  }, [noteId, reveal])

  return (
    <section
      ref={pane}
      tabIndex={0}
      aria-label={`Preview: ${title}`}
      className={`np-preview-pane overflow-y-auto ${className}`}
    >
      {children}
    </section>
  )
}

/** In place of the lock screen when its code didn't download. */
function LockScreenMissing({ reload, onRetry }: { reload: boolean; onRetry(): void }) {
  const panel = useRef<HTMLDivElement>(null)
  // Focus on nothing (the Try again that had it went with the last try): the keyboard carries
  // on from here. Focus anywhere else stays put.
  useEffect(() => {
    const at = document.activeElement
    if (!at || at === document.body) panel.current?.querySelector('button')?.focus()
  }, [])
  const button = 'h-10 rounded-md text-ui-13 max-sm:h-11'
  const primary = `${button} bg-accent font-medium text-accent-fg`
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4">
      <div ref={panel} className="flex w-full max-w-xs flex-col gap-3 text-center">
        <LockKeyhole size={26} aria-hidden className="mx-auto text-fg-muted" />
        <p role="alert" className="text-ui-12.5 text-fg-muted">
          {reload
            ? 'Couldn’t load the lock screen — reload Blankleaf, then try again.'
            : 'Couldn’t load the lock screen — check your connection.'}
        </p>
        {reload && (
          <button type="button" onClick={reloadApp} className={primary}>
            Reload
          </button>
        )}
        <button
          type="button"
          onClick={onRetry}
          className={reload ? `${button} border border-border text-fg hover:bg-bg-hover` : primary}
        >
          Try again
        </button>
      </div>
    </div>
  )
}

interface LockLoaderState {
  error: unknown
  /** After a failed download: whether reloading is the way out (see failedTry). */
  failed: { reload: boolean } | null
}

/**
 * A locked note's lock screen, once its code has downloaded. If it doesn't download, a message
 * takes its place with a way to try again, and the rest of the app carries on.
 */
class LockScreenLoader extends Component<{ noteId: string }, LockLoaderState> {
  state: LockLoaderState = { error: null, failed: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof CodeLoadError)) return
    console.error('Blankleaf: the lock screen didn’t download', error.cause)
    this.setState({ failed: { reload: failedTry(LockScreen) } })
  }

  render() {
    const { error, failed } = this.state
    // Something wrong inside the lock screen rather than a download: the app's own boundary
    // handles it.
    if (error && !(error instanceof CodeLoadError)) throw error
    // The message shows once it's known what to suggest (just after the failure).
    if (error)
      return (
        failed && (
          <LockScreenMissing
            reload={failed.reload}
            onRetry={() => this.setState({ error: null, failed: null })}
          />
        )
      )
    return (
      <Suspense fallback={null}>
        <LockScreen.Code noteId={this.props.noteId} />
      </Suspense>
    )
  }
}

function NoteView(props: { noteId: string; viewOverride?: 'edit' | 'preview' }) {
  const locked = useAppStore((s) => !!s.notes[props.noteId]?.locked)
  if (!locked) return <OpenNote {...props} />
  return <LockScreenLoader noteId={props.noteId} />
}

function OpenNote({
  noteId,
  viewOverride,
  side = false,
}: {
  noteId: string
  viewOverride?: 'edit' | 'preview'
  side?: boolean
}) {
  const markdown = useAppStore((s) => s.notes[noteId]?.mode === 'markdown')
  const saved = useAppStore((s) =>
    markdown ? (s.session.perTab[noteId]?.previewMode ?? 'edit') : 'edit',
  )
  // Phones pass their own Edit/Preview choice; it never changes the saved (laptop) view.
  const zen = useAppStore((s) => s.session.zen)
  const chosen = markdown && viewOverride ? viewOverride : saved
  // Zen shows the text alone, not beside its preview.
  const view = zen && chosen === 'split' ? 'edit' : chosen
  const content = useAppStore((s) => s.notes[noteId]?.content ?? '')
  // A long note's preview is rebuilt when typing pauses, not on every keystroke.
  const deferred = useCalmValue(content, INSTANT_PREVIEW_CHARS)

  if (view === 'preview')
    return (
      <PreviewPane noteId={noteId} side={side} replacesEditor className="min-h-0 flex-1">
        <Preview source={deferred} noteId={noteId} />
      </PreviewPane>
    )
  // Edit and Split keep the editor in the same place, so switching between them doesn't
  // rebuild it (and lose the cursor).
  const split = view === 'split'
  return (
    <div className={split ? 'grid min-h-0 flex-1 grid-cols-2' : 'flex min-h-0 flex-1 flex-col'}>
      <div
        className={
          split
            ? 'flex min-h-0 min-w-0 flex-col border-r border-border'
            : 'flex min-h-0 min-w-0 flex-1 flex-col'
        }
      >
        <Editor noteId={noteId} side={side} />
      </div>
      {split && (
        <PreviewPane noteId={noteId} side={side} className="min-h-0 min-w-0 bg-bg">
          <Preview source={deferred} noteId={noteId} />
        </PreviewPane>
      )}
    </div>
  )
}

/** The outline beside a Markdown note being edited, while the setting is on. */
function Outline({ noteId }: { noteId: string }) {
  const show = useAppStore((s) => {
    const note = s.notes[noteId]
    const view = s.session.perTab[noteId]?.previewMode ?? 'edit'
    return (
      s.settings.showOutline &&
      !s.session.zen &&
      !!note &&
      note.mode === 'markdown' &&
      !note.locked &&
      view !== 'preview'
    )
  })
  return show ? <OutlinePanel noteId={noteId} /> : null
}

/** A second note beside the active one, on screens wide enough for two. */
function SideNote({ activeId }: { activeId: string }) {
  const wide = useIsWide()
  const zen = useAppStore((s) => s.session.zen)
  // The toolbar acts on this note while it has the cursor: say so in its header.
  const editing = useAppStore((s) => s.ui.sideFocused)
  const note = useAppStore((s) => {
    const id = s.session.splitNoteId
    return id && id !== activeId ? s.notes[id] : undefined
  })
  const shown = wide && !zen && !!note && note.deletedAt === null
  // Commands follow the side note while it has the cursor, even through a switch to preview;
  // once it's gone from the screen (closed, zen, a narrow window) they go back to the main one,
  // and so does the cursor, which would otherwise be lost to the page. That's so too when only
  // its Close button had the focus, tabbed to from the main note.
  const wasShown = useRef(false)
  useEffect(() => {
    const went = wasShown.current && !shown
    wasShown.current = shown
    const { ui, setUi } = getStore().getState()
    if (shown || (!went && !ui.sideFocused)) return
    if (ui.sideFocused) setUi({ sideFocused: false })
    const now = document.activeElement
    if (!now || now === document.body)
      document
        .querySelector<HTMLElement>('main .cm-content, main .np-preview-pane')
        ?.focus({ preventScroll: true })
  }, [shown])
  if (!shown) return null
  const title = displayTitle(note)
  return (
    <section
      aria-label={`Side-by-side note: ${title}`}
      data-editing={editing || undefined}
      className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border"
    >
      <div
        className={`flex h-8 shrink-0 items-center gap-2 border-b bg-bg-sunken pl-3 pr-1 text-ui-12.5 ${
          editing ? 'border-b-accent text-fg' : 'border-border text-fg-muted'
        }`}
      >
        <span dir="auto" className="min-w-0 flex-1 truncate">
          {title}
        </span>
        <button
          type="button"
          aria-label="Close side-by-side note"
          title="Close side-by-side note"
          onClick={() => getStore().getState().setSplitNote(null)}
          className="grid size-6 place-items-center rounded hover:bg-bg-hover hover:text-fg"
        >
          <X size={14} />
        </button>
      </div>
      {note.locked ? (
        <p className="grid flex-1 place-items-center p-4 text-center text-ui-12.5 text-fg-muted">
          This note is locked. Open its tab to unlock it.
        </p>
      ) : (
        // The side note gets its own Edit/Split/Preview view, format chip and readability panel.
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <PadBannerLoader noteId={note.id} />
          <OpenNote key={note.id} noteId={note.id} side />
          <VoiceStatus noteId={note.id} />
          <DetectChip noteId={note.id} />
          <ReadabilityLoader key={`readability-${note.id}`} noteId={note.id} />
        </div>
      )}
    </section>
  )
}

/** A live pad's status above the note, on phones. */
function PhonePadStatus({ noteId }: { noteId: string }) {
  const live = useAppStore((s) => s.notes[noteId]?.pad?.state === 'live')
  if (!live) return null
  return (
    <div className="flex shrink-0 justify-end border-b border-border bg-bg-sunken px-1 text-ui-12 text-fg-faint">
      <PadStatusLoader noteId={noteId} side="bottom" />
    </div>
  )
}

/** In place of a note while no tab is open. */
function NoNoteOpen() {
  const button = useRef<HTMLButtonElement>(null)
  // The last tab went (to Trash, or closed) and took the focus with it: it comes here, not to
  // the page. Focus anywhere else stays put.
  useEffect(() => {
    const at = document.activeElement
    if (!at || at === document.body) button.current?.focus()
  }, [])
  return (
    <div className="grid flex-1 place-items-center">
      <button
        ref={button}
        type="button"
        onClick={() => getStore().getState().newNote()}
        className="flex items-center gap-2 rounded-md px-3 py-2 text-fg-muted hover:bg-bg-hover hover:text-fg"
      >
        <Plus size={15} />
        New note
      </button>
    </div>
  )
}

/**
 * Fills all remaining space with the active note's editor, or an empty state. Phones render
 * the toolbar themselves (above the keyboard) and pass their own Edit/Preview view.
 */
export function EditorArea({
  viewOverride,
  showToolbar = true,
}: {
  viewOverride?: 'edit' | 'preview'
  showToolbar?: boolean
} = {}) {
  const zen = useAppStore((s) => s.session.zen)
  const activeId = useAppStore((s) => s.session.activeTabId)
  const sideNote = useAppStore((s) => (s.ui.sideFocused ? s.session.splitNoteId : null))
  const toolbarNote = sideNote ?? activeId
  // Whether the toolbar's own note is locked (the main one may be, while the side one isn't).
  const locked = useAppStore((s) => !!(toolbarNote && s.notes[toolbarNote]?.locked))
  const toolbar = useAppStore((s) => s.settings.showToolbar && !s.session.zen) && !locked
  return (
    <main className={`relative flex min-h-0 min-w-0 flex-1 flex-col bg-bg${zen ? ' np-zen' : ''}`}>
      {/* The page's top heading, for screen-reader users who jump by headings. */}
      <h1 className="sr-only">Blankleaf</h1>
      {activeId && toolbar && showToolbar && <Toolbar key={toolbarNote} noteId={toolbarNote!} />}
      {activeId ? (
        <div className="flex min-h-0 flex-1">
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Phones have no status bar: a pad's status and people list show here instead. */}
            {viewOverride && !zen && <PhonePadStatus key={activeId} noteId={activeId} />}
            <PadBannerLoader noteId={activeId} />
            <NoteView key={activeId} noteId={activeId} viewOverride={viewOverride} />
            <PadAnnouncerLoader key={`pad-${activeId}`} noteId={activeId} />
            <VoiceStatus noteId={activeId} />
            {!zen && <SampleHint noteId={activeId} />}
            {!zen && <DetectChip noteId={activeId} />}
            {!zen && <ReadabilityLoader key={`readability-${activeId}`} noteId={activeId} />}
          </div>
          {!viewOverride && <Outline key={`outline-${activeId}`} noteId={activeId} />}
          {!viewOverride && <SideNote activeId={activeId} />}
        </div>
      ) : (
        <NoNoteOpen />
      )}
    </main>
  )
}

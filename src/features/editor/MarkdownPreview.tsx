import {
  type ComponentProps,
  createContext,
  memo,
  useCallback,
  useContext,
  useDeferredValue,
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import nginx from 'highlight.js/lib/languages/nginx'
import powershell from 'highlight.js/lib/languages/powershell'
import { common } from 'lowlight'
import rehypeHighlight from 'rehype-highlight'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { taskLabelAt } from '../checklist/taskToggle'
import { TaskHint } from './taskHint'
import { NOTE_HREF, remarkNoteLinks } from '../links/remarkNoteLinks'
import { Diagram } from './Diagram'
import { PreviewBoundary } from './PreviewBoundary'
import { remarkBlankTasks } from './remarkBlankTasks'
import { ReadyDiagrams } from './readyDiagrams'
import { headingsBefore, previewChunks, type Chunk } from './previewChunks'
import { loadMath, needsMath, type MathPlugins, type RichExtras } from './richContent'
import { rehypeAutoDir } from './textDirection'

/** Opens `[[Title]]` links as notes; only given in the editor's own preview. */
const NoteLinkOpener = createContext<((title: string) => void) | null>(null)

/** A note link's title. A stray % (`[sale](#note:50%off)`) is taken as typed. */
function noteTitle(encoded: string): string {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

/**
 * The sanitizer prefixes every id, so a note can't clobber the page's globals (`window.x`).
 * In-page links get the same prefix, so they still find their footnote.
 */
const ID_PREFIX = defaultSchema.clobberPrefix ?? ''
/** Footnote ids are left unprefixed here: the sanitizer adds the prefix, once. */
const REMARK_REHYPE = { clobberPrefix: '' }

/**
 * Scroll to a footnote (or back to its reference) or a heading in this preview, and take the
 * focus there.
 */
function jumpTo(from: HTMLElement, id: string) {
  // Two previews can show side by side, each with its own footnote 1. A big note's preview is
  // one page drawn in chunks: a link can go to a heading in another chunk.
  const preview = from.closest('.md-preview-chunked') ?? from.closest('.md-preview') ?? document
  const targets = [...preview.querySelectorAll<HTMLElement>('[id]')]
  // A link to "Café" comes encoded (#caf%C3%A9), as in the address bar. A footnote's id is
  // encoded the same way; a heading's isn't.
  const decoded = noteTitle(id)
  const target = targets.find((el) => el.id === id) ?? targets.find((el) => el.id === decoded)
  if (!target) return
  target.scrollIntoView({ block: 'center' })
  // A footnote can't take focus by itself: let it, so the next Tab carries on from there.
  if (target.tabIndex < 0) target.tabIndex = -1
  target.focus({ preventScroll: true })
}

function Link({ node: _node, href, ...props }: ComponentProps<'a'> & ExtraProps) {
  const openNote = useContext(NoteLinkOpener)
  if (openNote && href?.startsWith(NOTE_HREF)) {
    const title = noteTitle(href.slice(NOTE_HREF.length))
    return (
      <a
        {...props}
        href={href}
        className="np-note-link"
        onClick={(e) => {
          e.preventDefault()
          openNote(title)
        }}
      />
    )
  }
  // A footnote or other link within the note. In a new tab it would only open Blankleaf again.
  if (href?.startsWith('#')) {
    const id = ID_PREFIX + href.slice(1)
    return (
      <a
        {...props}
        href={`#${id}`}
        onClick={(e) => {
          // The address bar's # is the app's own (share links live there): leave it alone.
          e.preventDefault()
          jumpTo(e.currentTarget, id)
        }}
      />
    )
  }
  return <a {...props} href={href} target="_blank" rel="noopener noreferrer" />
}
const link: Components['a'] = Link
/** On paper a `[[Title]]` link is its title alone: there's no note to open there. */
const printedLink: Components['a'] = (props) =>
  props.href?.startsWith(NOTE_HREF) ? <span>{props.children}</span> : <Link {...props} />

/** The source offset of the task item a checkbox belongs to (set by its <li>). */
const TaskItem = createContext<number | null>(null)
const Tasks = createContext<{ source: string; onToggleTask?(offset: number): void } | null>(null)

const listItem: Components['li'] = ({ node, children, ...props }) => {
  const offset = String(props.className ?? '').includes('task-list-item')
    ? (node?.position?.start.offset ?? null)
    : null
  return (
    <TaskItem.Provider value={offset}>
      <li {...props}>{children}</li>
    </TaskItem.Provider>
  )
}

/** Task boxes tick and untick the note's text, when the preview is editable. */
/** highlight.js's common set, plus formats the editor highlights that it leaves out. */
const FENCE_LANGUAGES = { ...common, dockerfile, nginx, powershell }

function TaskBox({ node: _node, ...props }: ComponentProps<'input'> & ExtraProps) {
  const offset = useContext(TaskItem)
  const tasks = useContext(Tasks)
  const hint = useContext(TaskHint)
  // Show a tick at once: the rendered text catches up a moment later. Only until the text
  // changes (caught up, undone, a line gone above): from then on the box follows the text.
  const [ticked, setTicked] = useState<{ source: string; to: boolean } | null>(null)
  const pending = ticked && ticked.source === tasks?.source ? ticked : null
  if (ticked && !pending) setTicked(null)
  if (props.type !== 'checkbox' || offset === null || !tasks) return <input {...props} />
  const { source, onToggleTask } = tasks
  // Read-only (shared, printed and exported notes): still named by its item for screen readers.
  if (!onToggleTask)
    return (
      <input
        {...props}
        aria-label={taskLabelAt(source, offset) || 'Empty task'}
        aria-describedby={hint ?? undefined}
      />
    )
  const checked = pending ? pending.to : !!props.checked
  return (
    <input
      type="checkbox"
      checked={checked}
      aria-label={taskLabelAt(source, offset) || 'Empty task'}
      onChange={() => {
        setTicked({ source, to: !checked })
        onToggleTask(offset)
      }}
      className="cursor-pointer"
    />
  )
}

type HastNode = {
  type: string
  value?: string
  tagName?: string
  children?: HastNode[]
  properties?: { className?: unknown; id?: unknown }
}
/** The words in `n`. */
const textOf = (n: HastNode): string =>
  n.type === 'raw' ? '' : (n.value ?? (n.children ?? []).map(textOf).join(''))

/** A heading's id as GitHub makes it: lowercase, no punctuation, a hyphen for each space. */
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')

/**
 * Headings get ids as on GitHub (`# Set up` is #set-up, a second one #set-up-1), so links to
 * them work. The sanitizer prefixes them, as it does footnotes. In a big note's chunk, `before`
 * holds the headings of the chunks above it (one per line), so ids stay unique across the note.
 */
function rehypeHeadingIds({ before = '' }: { before?: string } = {}) {
  return (tree: HastNode) => {
    const used = new Map<string, number>()
    const idFor = (base: string) => {
      let id = base
      while (used.has(id)) {
        const n = (used.get(base) ?? 0) + 1
        used.set(base, n)
        id = `${base}-${n}`
      }
      used.set(id, 0)
      return id
    }
    for (const text of before.split('\n')) if (slug(text)) idFor(slug(text))
    const headings: HastNode[] = []
    const walk = (node: HastNode) => {
      // Footnotes have ids already: a heading doesn't take one of theirs.
      if (node.properties?.id !== undefined) used.set(String(node.properties.id), 0)
      else if (/^h[1-6]$/.test(node.tagName ?? '')) headings.push(node)
      node.children?.forEach(walk)
    }
    walk(tree)
    for (const heading of headings) {
      const base = slug(textOf(heading))
      if (base) heading.properties = { ...heading.properties, id: idFor(base) }
    }
  }
}

/** A ```mermaid block becomes a drawing; every other code block stays as it is. */
const preBlock: Components['pre'] = ({ node, children, ...props }) => {
  const code = (node as HastNode | undefined)?.children?.find((c) => c.tagName === 'code')
  const classes = code?.properties?.className
  if (code && Array.isArray(classes) && classes.includes('language-mermaid'))
    return <Diagram code={textOf(code).replace(/\n$/, '')} />
  // Long lines scroll sideways: a stop for the keyboard, so the arrow keys can scroll them. A
  // named group, not a landmark: a note can have many, and landmarks need names of their own.
  return (
    <pre {...props} tabIndex={0} role="group" aria-label="Code">
      {children}
    </pre>
  )
}

/** On phones a wide table scrolls sideways, in a box the keyboard can stop at to scroll it. */
const tableBlock: Components['table'] = ({ node: _node, ...props }) => (
  <div className="md-table" tabIndex={0} role="group" aria-label="Table">
    <table {...props} />
  </div>
)

const components: Components = {
  a: link,
  li: listItem,
  input: TaskBox,
  pre: preBlock,
  table: tableBlock,
}

/** Loading an outside image would tell its site who opened the note, so it becomes a link. */
const imageAsLink: Components['img'] = ({ src, alt }) =>
  typeof src === 'string' && /^https?:/i.test(src) ? (
    <a href={src} target="_blank" rel="noopener noreferrer">
      {alt || 'Image'} (image link)
    </a>
  ) : null
const noRemoteImages: Components = { ...components, img: imageAsLink }

/**
 * Math plugins for this text: given up front (static copies) or loaded when first needed. If
 * their code doesn't download (offline before it was saved for offline use), formulas show as
 * written, with a note, and it tries again with the next change to the text or once back online.
 */
function useMath(source: string, given?: MathPlugins): { math?: MathPlugins; failed: boolean } {
  const wanted = !given && needsMath(source)
  const [loaded, setLoaded] = useState<MathPlugins>()
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!wanted || loaded) return
    let alive = true
    void loadMath().then(
      (m) => {
        if (!alive) return
        setLoaded(m)
        setFailed(false)
      },
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
  }, [wanted, loaded, source, tries])
  useEffect(() => {
    if (!failed) return
    const retry = () => setTries((n) => n + 1)
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [failed])
  if (given) return { math: given, failed: false }
  return { math: wanted ? loaded : undefined, failed: wanted && failed }
}

/** Rendered Markdown (GFM). Output is sanitized: no scripts, handlers or javascript: links. */
export const MarkdownPreview = memo(function MarkdownPreview({
  source,
  className,
  onToggleTask,
  extras,
  remoteImages = true,
  onOpenNote,
  noteLinksAsText = false,
  bare = false,
  headingsBefore,
}: {
  source: string
  className?: string
  /** Makes task-list boxes clickable: called with the ticked item's offset in the text. */
  onToggleTask?(offset: number): void
  /** Math and diagrams prepared in advance, for print and export. */
  extras?: RichExtras
  /** False for notes from other people and for exported pages. */
  remoteImages?: boolean
  /** Makes `[[Title]]` links open notes. Left out for shared, printed and exported notes. */
  onOpenNote?(title: string): void
  /** Shows `[[Title]]` as the title alone, without its brackets: for printed notes. */
  noteLinksAsText?: boolean
  /** One chunk of a bigger preview: no landmark of its own. */
  bare?: boolean
  /** In a chunk: the headings above it, one per line, so its heading ids go on from them. */
  headingsBefore?: string
}) {
  const { math, failed: mathFailed } = useMath(source, extras?.math)
  const shown = remoteImages ? components : noRemoteImages
  const tasks = useMemo(() => ({ source, onToggleTask }), [source, onToggleTask])
  return (
    // Not only around the editor's preview: shared and printed notes are drawn here too, and in
    // a big note only the chunk that can't be drawn falls back.
    <PreviewBoundary source={source}>
      <ReadyDiagrams.Provider value={extras?.diagrams}>
        <NoteLinkOpener.Provider value={onOpenNote ?? null}>
          <Tasks.Provider value={tasks}>
            <article
              role={bare ? 'none' : undefined}
              aria-label={bare ? undefined : 'Markdown preview'}
              className={className ? `md-preview ${className}` : 'md-preview'}
            >
              {mathFailed && (
                <p role="status" className="md-math-error text-warn">
                  Couldn’t load the formula tools, so formulas show as written. Check your
                  connection (or reload the page if it keeps failing).
                </p>
              )}
              <ReactMarkdown
                remarkPlugins={[
                  remarkGfm,
                  remarkBlankTasks,
                  ...(onOpenNote || noteLinksAsText ? [remarkNoteLinks] : []),
                  ...(math?.remark ?? []),
                ]}
                remarkRehypeOptions={REMARK_REHYPE}
                // HTML typed in the note (<details>, <kbd>, <br>…) is parsed first, then everything
                // is sanitized (keeps only safe markup, incl. language-* classes: no scripts, no
                // handlers, no javascript: links), then highlighted: highlighting only wraps text in
                // spans, so it can't reintroduce anything unsafe. Heading ids go in before it too.
                rehypePlugins={[
                  rehypeRaw,
                  [rehypeHeadingIds, { before: headingsBefore }],
                  rehypeSanitize,
                  rehypeAutoDir,
                  ...(math?.rehype ?? []),
                  [rehypeHighlight, { detect: false, languages: FENCE_LANGUAGES }],
                ]}
                components={noteLinksAsText ? { ...shown, a: printedLink } : shown}
              >
                {source}
              </ReactMarkdown>
            </article>
          </Tasks.Provider>
        </NoteLinkOpener.Provider>
      </ReadyDiagrams.Provider>
    </PreviewBoundary>
  )
})

/** One chunk, with checklist ticks mapped back to their place in the whole note. */
const ChunkView = memo(function ChunkView({
  chunk,
  headings,
  onToggleTask,
  onOpenNote,
}: {
  chunk: Chunk
  /** The headings in the chunks above this one. */
  headings: string
  onToggleTask?(offset: number): void
  onOpenNote?(title: string): void
}) {
  // Read at click time: an edit earlier in the note moves the chunk without redrawing it.
  const offset = useRef(chunk.offset)
  useLayoutEffect(() => {
    offset.current = chunk.offset
  })
  const toggle = useCallback((o: number) => onToggleTask?.(o + offset.current), [onToggleTask])
  return (
    <MarkdownPreview
      source={chunk.text}
      onToggleTask={onToggleTask ? toggle : undefined}
      onOpenNote={onOpenNote}
      bare
      headingsBefore={headings}
    />
  )
})

/**
 * A big note's preview, drawn in chunks of paragraphs: an edit redraws only its chunk, and the
 * first draw happens in the background, a chunk at a time, so the page never freezes.
 */
export function ChunkedPreview({
  source,
  onToggleTask,
  onOpenNote,
  inPlace = false,
}: {
  source: string
  onToggleTask?(offset: number): void
  onOpenNote?(title: string): void
  /**
   * In place of the whole note's preview (it grew past the size drawn in chunks): drawn there at
   * once, so the page stays where it was scrolled to instead of starting out empty.
   */
  inPlace?: boolean
}) {
  const chunks = useMemo(() => previewChunks(source), [source])
  const shown = useDeferredValue(chunks, inPlace ? undefined : EMPTY)
  // Strings, so a chunk redraws only when the headings above it change.
  const before = useMemo(() => headingsBefore(shown), [shown])
  return (
    <article aria-label="Markdown preview" className="md-preview-chunked">
      {shown.map((c, i) => (
        <ChunkView
          key={i}
          chunk={c}
          headings={before[i]}
          onToggleTask={onToggleTask}
          onOpenNote={onOpenNote}
        />
      ))}
    </article>
  )
}
const EMPTY: Chunk[] = []

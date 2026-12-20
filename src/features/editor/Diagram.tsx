import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ReadyDiagrams } from './readyDiagrams'

const watchTheme = (cb: () => void) => {
  const observer = new MutationObserver(cb)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}
const isDark = () => document.documentElement.dataset.theme === 'dark'

/** Past Mermaid's limits (500 links, 50,000 characters) a diagram isn't wrong, just too big. */
const isTooBig = (e: unknown) => (e as { code?: unknown } | null)?.code === 'LIMIT'

/** Kinds of diagram whose Mermaid names read better in other words ("er"). */
const KINDS: Record<string, string> = {
  er: 'Entity relationship',
  pie: 'Pie chart',
  journey: 'User journey',
  mindmap: 'Mind map',
  xychart: 'XY chart',
  c4: 'C4',
}

/**
 * What a screen reader calls a drawing: its own accTitle and accDescr, which Mermaid puts in the
 * SVG, or else its kind ("Flowchart diagram", from the kind Mermaid notes on the SVG).
 */
function labelsOf(svg: string) {
  const root = /^\s*<svg\b[^>]*>/.exec(svg)?.[0] ?? ''
  const attr = (name: string) => new RegExp(`\\s${name}="([^"]+)"`).exec(root)?.[1]
  const inside = (name: string) => {
    const id = attr(name)
    return id && svg.includes(`id="${id}"`) ? id : undefined
  }
  const title = inside('aria-labelledby')
  const kind = attr('aria-roledescription')
    ?.replace(/-(v2|elk)$/, '')
    .replace(/Diagram$/, '')
  const words = kind && (KINDS[kind] ?? kind.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`))
  const name = words ? `${words[0].toUpperCase()}${words.slice(1)} diagram` : 'Diagram'
  return {
    'aria-labelledby': title,
    'aria-label': title ? undefined : name,
    'aria-describedby': inside('aria-describedby'),
  }
}

/** A Mermaid diagram. Shows its code until drawn, and if it can't be drawn. */
export function Diagram({ code }: { code: string }) {
  const ready = useContext(ReadyDiagrams)
  const dark = useSyncExternalStore(watchTheme, isDark, () => false)
  // `loadFailed`: the attempt at which the drawing code itself didn't arrive (offline, or an old
  // tab whose files a newer version replaced). That's no fault of the diagram's.
  const [drawn, setDrawn] = useState<{
    code: string
    svg: string | null
    loadFailed?: number
    tooBig?: boolean
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // The focus was on what the drawing takes the place of (Try again, or the code): pass it on.
  const handOver = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const codeBox = useRef<HTMLPreElement>(null)

  useEffect(() => {
    if (ready) return
    // Edited again (or closed) before its turn to be drawn: that drawing is skipped.
    const outdated = new AbortController()
    const { signal } = outdated
    // Wait for a pause in typing: drawing on every keystroke would be slow.
    const timer = setTimeout(() => {
      void import('./diagramEngine').then(
        (m) =>
          m.renderDiagram(code, dark, signal).then(
            (svg) => {
              if (signal.aborted) return
              if (document.activeElement === codeBox.current) handOver.current = true
              setDrawn({ code, svg })
            },
            (e) => !signal.aborted && setDrawn({ code, svg: null, tooBig: isTooBig(e) }),
          ),
        () => !signal.aborted && setDrawn({ code, svg: null, loadFailed: attempt }),
      )
    }, 200)
    return () => {
      outdated.abort()
      clearTimeout(timer)
    }
  }, [code, ready, dark, attempt])

  const svg = ready ? ready.get(code) : drawn?.svg
  const failed = ready ? !svg : drawn?.code === code && drawn.svg === null
  const loadFailed = !ready && failed && drawn?.loadFailed !== undefined
  const retrying = loadFailed && drawn?.loadFailed !== attempt

  // Try again, or the code, gives way to the drawing once it's drawn: keep the focus there, not
  // lost.
  useEffect(() => {
    if (!svg || !handOver.current) return
    handOver.current = false
    if (document.activeElement === document.body) box.current?.focus()
  }, [svg])

  // Each scrolls sideways when it's wide: a stop for the keyboard, to scroll it. A named group,
  // as code blocks are (not a landmark: a note can have many).
  return (
    <>
      {svg && !failed ? (
        <div ref={box} className="md-diagram" tabIndex={0} role="group" aria-label="Diagram">
          <div
            role="img"
            {...labelsOf(svg)}
            // Sanitized by diagramEngine.
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      ) : (
        <pre ref={codeBox} tabIndex={0} role="group" aria-label="Diagram code">
          <code>{code}</code>
        </pre>
      )}
      {failed && !ready && !loadFailed && (
        <p className="md-diagram-error" role="status">
          {drawn?.tooBig
            ? 'This diagram is too big to draw (Mermaid’s limit is 500 links, or 50,000 characters). Try splitting it up.'
            : 'This diagram couldn’t be drawn. Check its Mermaid syntax.'}
        </p>
      )}
      {loadFailed && (
        <p className="md-diagram-error">
          <span role="status">
            {retrying
              ? 'Loading the diagram tools…'
              : 'Couldn’t load the diagram tools. Check your connection, then try again (or reload the page if it keeps failing).'}
          </span>{' '}
          <button
            type="button"
            onClick={() => {
              handOver.current = true
              setAttempt(attempt + 1)
            }}
            className="h-8 rounded-md border border-border px-3 text-ui-12.5 text-fg hover:bg-bg-hover max-sm:h-11 max-sm:text-ui-14"
          >
            Try again
          </button>
        </p>
      )}
    </>
  )
}

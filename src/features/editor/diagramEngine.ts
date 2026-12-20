/**
 * Draws Mermaid diagrams. Notes can come from other people through share links, so diagrams run
 * in Mermaid's strictest mode and the resulting SVG is sanitized again before it reaches the page.
 */
import mermaid from 'mermaid'
import { cleanDiagramSvg, withoutOutsideImages } from './diagramSvg'

let queue: Promise<unknown> = Promise.resolve()
let count = 0

/**
 * Diagrams are drawn one at a time, so requests wait their turn. One that's out of date by then
 * (its `signal` aborted: the diagram was edited again, or closed) isn't drawn. One past Mermaid's
 * limits is turned down with the code 'LIMIT'.
 */
export function renderDiagram(code: string, dark = false, signal?: AbortSignal): Promise<string> {
  const run = queue.then(async () => {
    signal?.throwIfAborted()
    const text = withoutOutsideImages(code)
    mermaid.initialize({
      // No links or images from another site.
      securityLevel: 'stricter',
      // A diagram can pick a theme, but not its colours or font one by one.
      secure: ['themeVariables', 'fontFamily'],
      // A diagram can't change these.
      limits: { maxSourceLength: 50_000, maxEdges: 500 },
      // Mermaid 13 changed its default colours, layout and curves: keep notes' diagrams as they
      // were. A diagram's own settings can still pick another.
      theme: dark ? 'classic-dark' : 'classic',
      layout: 'dagre',
      flowchart: { curve: 'basis' },
      // Plain colours, which exported pages show in any browser.
      output: { cssVariables: false },
    })
    const { svg } = await mermaid.render(`np-diagram-${++count}`, text)
    return cleanDiagramSvg(svg)
  })
  queue = run.catch(() => {})
  return run
}

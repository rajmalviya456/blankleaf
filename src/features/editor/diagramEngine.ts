/**
 * Draws Mermaid diagrams. Notes can come from other people through share links, so diagrams run
 * in Mermaid's strict mode and the resulting SVG is sanitized again before it reaches the page.
 */
import mermaid from 'mermaid'
import { cleanDiagramSvg, withoutOutsideImages } from './diagramSvg'

/** Elements that fetch what they point to as soon as they're on the page. */
const LOADING_TAGS = [
  'img',
  'image',
  'feImage',
  'picture',
  'source',
  'video',
  'audio',
  'track',
  'iframe',
  'embed',
  'object',
  'input',
  'link',
  'use',
]

let queue: Promise<unknown> = Promise.resolve()
let count = 0

/**
 * Mermaid's longest diagram (a limit a diagram can't raise). Past it Mermaid draws a box saying
 * so, in place of the diagram and its code: it's turned down here instead, so the code shows.
 */
const MAX_TEXT = 50_000

/**
 * Mermaid can only draw one diagram at a time, so requests wait their turn. One that's out of
 * date by then (its `signal` aborted: the diagram was edited again, or closed) isn't drawn.
 */
export function renderDiagram(code: string, dark = false, signal?: AbortSignal): Promise<string> {
  const run = queue.then(async () => {
    signal?.throwIfAborted()
    const text = withoutOutsideImages(code)
    if (text.length > MAX_TEXT) throw new Error('Maximum text size in diagram exceeded')
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // A diagram's own settings can't change these: they could load outside styles, or put
      // HTML (an <img>, say) on the page while it's drawn.
      secure: [
        'secure',
        'securityLevel',
        'startOnLoad',
        'maxTextSize',
        'suppressErrorRendering',
        'maxEdges',
        'themeCSS',
        'themeVariables',
        'fontFamily',
        'altFontFamily',
        'htmlLabels',
        'dompurifyConfig',
      ],
      // Text some diagrams always show as HTML (a service's icon text) can't load anything.
      dompurifyConfig: {
        FORBID_TAGS: ['style', ...LOADING_TAGS],
        FORBID_ATTR: ['src', 'srcset', 'href', 'xlink:href', 'background', 'poster', 'style'],
      },
      suppressErrorRendering: true,
      theme: dark ? 'dark' : 'default',
      // Mermaid 12 changed its default layout and look: keep notes' diagrams as they were. A
      // diagram's own settings can still pick another.
      look: 'classic',
      layout: 'dagre',
      htmlLabels: false,
    })
    const id = `np-diagram-${++count}`
    try {
      const { svg } = await mermaid.render(id, text)
      return cleanDiagramSvg(svg)
    } finally {
      document.getElementById(id)?.remove()
      document.getElementById(`d${id}`)?.remove()
    }
  })
  queue = run.catch(() => {})
  return run
}

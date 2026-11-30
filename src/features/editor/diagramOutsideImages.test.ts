import { renderDiagram } from './diagramEngine'
import { withoutOutsideImages } from './diagramSvg'

// Real Mermaid, drawing in jsdom: it measures text, which jsdom can't, so every box is 40×16.
beforeAll(() => {
  const proto = SVGElement.prototype as unknown as Record<string, unknown>
  proto.getBBox ??= () => ({ x: 0, y: 0, width: 40, height: 16 })
  proto.getComputedTextLength ??= () => 40
})

/**
 * Elements that would fetch an outside address, seen while the diagram is drawn: on the page,
 * an <img> or <image> starts loading as soon as it's there, before the drawing is cleaned.
 */
async function outsideFetchesWhileDrawing(code: string): Promise<string[]> {
  const seen = new Map<Element, string>()
  const look = (el: Element) => {
    for (const img of [el, ...el.querySelectorAll('*')]) {
      const tag = img.localName.toLowerCase()
      if (tag !== 'img' && tag !== 'image' && tag !== 'feimage') continue
      const url =
        img.getAttribute('src') ?? img.getAttribute('href') ?? img.getAttribute('xlink:href') ?? ''
      if (!/^\s*(https?:)?\/\//i.test(url) || !img.isConnected || seen.has(img)) continue
      seen.set(img, url)
      // jsdom fetches nothing, and Mermaid waits for a label's image: it fails, as offline.
      setTimeout(() => img.dispatchEvent(new Event('error')))
    }
  }
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes' && r.target instanceof Element) look(r.target)
      r.addedNodes.forEach((n) => n instanceof Element && look(n))
    }
  })
  watch.observe(document, { subtree: true, childList: true, attributes: true })
  try {
    await renderDiagram(code).catch(() => '')
    // Anything still waiting to be reported.
    for (const r of watch.takeRecords()) {
      if (r.target instanceof Element) look(r.target)
      r.addedNodes.forEach((n) => n instanceof Element && look(n))
    }
  } finally {
    watch.disconnect()
  }
  return [...seen.values()]
}

describe('drawing a diagram fetches nothing from another site', () => {
  it.each([
    [
      'an image in a label, with HTML labels turned on by the diagram',
      `%%{init: {"htmlLabels": true}}%%\nflowchart TD\n  A["<img src='https://x.test/p.png'>"] --> B`,
    ],
    [
      'the same, turned on for flowcharts only',
      `%%{init: {"flowchart": {"htmlLabels": true}}}%%\nflowchart TD\n  A["<img src='https://x.test/p.png'>"] --> B`,
    ],
    [
      'the same, turned on in front matter',
      `---\nconfig:\n  htmlLabels: true\n---\nflowchart TD\n  A["<img src='https://x.test/p.png'>"] --> B`,
    ],
    [
      'a participant’s icon',
      `sequenceDiagram\n  participant Alice\n  properties Alice: {"icon":"https://x.test/a.png"}\n  Alice->>Bob: Hi`,
    ],
    [
      'a participant’s icon, spelt with escapes',
      `sequenceDiagram\n  participant Alice\n  PROPERTIES Alice: {"\\u0069con":"https://x.test/a.png"}\n  Alice->>Bob: Hi`,
    ],
    [
      'a participant’s icon, after another statement',
      `sequenceDiagram\n  participant Alice; properties Alice: {"icon":"//x.test/a.png"}\n  Alice->>Bob: Hi`,
    ],
    [
      'a participant’s icon, slipped in as the properties’ prototype',
      `sequenceDiagram\n  participant Alice\n  properties Alice: {"class":"a"}\n  properties Alice: {"__proto__":{"icon":"https://x.test/a.png"}}\n  Alice->>Bob: Hi`,
    ],
    ['an image shape', `flowchart TD\n  A@{ img: "https://x.test/p.png", label: "x" }`],
    [
      'an image in a service’s icon text (always HTML)',
      `architecture-beta\n  service s1 "<img src='https://x.test/p.png'>"[Server]`,
    ],
  ])('%s', async (_what, code) => {
    expect(await outsideFetchesWhileDrawing(code)).toEqual([])
  })

  it('a participant’s icon from the diagram itself still shows', async () => {
    const svg = await renderDiagram(
      `sequenceDiagram\n  participant Alice\n  properties Alice: {"icon":"@clock"}\n  Alice->>Bob: Hi`,
    )
    expect(svg).toContain('Alice')
  })
})

it('other diagrams keep lines that start with “properties”', () => {
  const er = 'erDiagram\n  properties ||--o{ rooms : has\n  properties { string address }'
  expect(withoutOutsideImages(er)).toBe(er)
  const state = 'stateDiagram-v2\n  properties --> saved : save'
  expect(withoutOutsideImages(state)).toBe(state)
})

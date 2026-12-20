import { renderDiagram } from './diagramEngine'
import { withoutOutsideImages } from './diagramSvg'

/** Addresses on another site that a finished drawing would load, or lead to. */
function outsideAddresses(svg: string): string[] {
  const root = new DOMParser().parseFromString(svg, 'text/html')
  const found: string[] = []
  for (const el of root.querySelectorAll('*')) {
    for (const { name, value } of el.attributes)
      if (
        (/^(src|srcset|href|xlink:href)$/.test(name) && /^\s*(\w+:)?\/\//.test(value)) ||
        /url\(\s*['"]?(?!['"]?#)/i.test(value)
      )
        found.push(`${name}=${value}`)
    if (el.localName === 'style')
      found.push(...(el.textContent?.match(/@import|image-set|url\(\s*['"]?(?!['"]?#)/gi) ?? []))
  }
  return found
}

/**
 * Elements that would fetch an outside address, seen while the diagram is drawn (on the page, an
 * <img> or <image> starts loading as soon as it's there) or left in the finished drawing.
 */
async function outsideFetches(code: string): Promise<string[]> {
  const seen = new Map<Element, string>()
  const look = (el: Element) => {
    for (const img of [el, ...el.querySelectorAll('*')]) {
      const tag = img.localName.toLowerCase()
      if (tag !== 'img' && tag !== 'image' && tag !== 'feimage') continue
      const url =
        img.getAttribute('src') ?? img.getAttribute('href') ?? img.getAttribute('xlink:href') ?? ''
      if (!/^\s*(https?:)?\/\//i.test(url) || !img.isConnected || seen.has(img)) continue
      seen.set(img, url)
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
    const svg = await renderDiagram(code)
    expect(svg).toContain('<svg')
    for (const address of outsideAddresses(svg)) seen.set(document.createElement('i'), address)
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
    [
      'styles, colours and fonts set by the diagram',
      `%%{init: {"themeCSS": ".node rect{fill:url(https://x.test/a)}", "fontFamily": "x;background:url(https://x.test/b)", "themeVariables": {"primaryColor": "url(https://x.test/c)"}}}%%\nflowchart TD\n  A --> B`,
    ],
    ['a link', `flowchart TD\n  A --> B\n  click A "https://x.test/page" "Go"`],
    ['a link in a label', `flowchart TD\n  A["<a href='https://x.test/'>go</a>"] --> B`],
  ])('%s', async (_what, code) => {
    expect(await outsideFetches(code)).toEqual([])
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

it.each(['style A fill:url(https://x.test/a)', 'classDef default fill:url(//x.test/b)'])(
  'a colour that’s really an address is refused or dropped: %s',
  async (line) => {
    const svg = await renderDiagram(`flowchart TD\n  A --> B\n  ${line}`).catch(() => '')
    expect(svg).not.toContain('x.test')
  },
)

it('a diagram can’t loosen the safety settings, or restyle itself past them', async () => {
  const svg = await renderDiagram(
    `%%{init: {"securityLevel": "loose", "theme": "base", "themeVariables": {"primaryColor": "#ff00aa"}}}%%\nflowchart TD\n  A --> B\n  click A "javascript:alert(1)"`,
  )
  expect(svg).toContain('<svg')
  expect(svg).not.toMatch(/javascript:|#ff00aa/i)
})

it('turns down a diagram past the limits, saying it’s too big', async () => {
  const edges = (n: number) => `graph TD\n${'  A --> B\n'.repeat(n)}`
  await expect(renderDiagram(edges(501))).rejects.toMatchObject({ code: 'LIMIT' })
  await expect(renderDiagram(edges(400))).resolves.toContain('<svg')
  await expect(renderDiagram(`graph TD\n%% ${'x'.repeat(50_000)}`)).rejects.toMatchObject({
    code: 'LIMIT',
  })
})

it('draws in the colours and curves notes’ diagrams always had', async () => {
  const code = 'flowchart TD\n  A --> B\n  A --> C'
  const light = await renderDiagram(code)
  // Mermaid's classic lilac boxes; the dark drawing differs.
  expect(light.toLowerCase()).toContain('#ececff')
  expect((await renderDiagram(code, true)).toLowerCase()).not.toContain('#ececff')
  // Curved (C) edges, not straight lines with rounded corners (Q).
  const drawn = new DOMParser().parseFromString(light, 'text/html')
  const edges = [...drawn.querySelectorAll('path[fill="none"]')].map((e) => e.getAttribute('d'))
  expect(edges).toHaveLength(2)
  for (const d of edges) expect(d).toMatch(/C/)
})

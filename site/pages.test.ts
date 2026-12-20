import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fillSiteUrl, HOME_URL, PAGES, renderPage, renderRobots, renderSitemap } from './pages.ts'

const rendered = PAGES.map((page) => ({ page, html: renderPage(page) }))
const attr = (html: string, re: RegExp) => re.exec(html)?.[1]

describe('site address', () => {
  it('is the custom domain, served from its root', () => {
    expect(HOME_URL).toBe('https://notepadby.therjlabs.com/')
  })

  it('is written once: the app page uses a placeholder the build fills in', () => {
    const source = readFileSync('index.html', 'utf8')
    expect(source).not.toMatch(/https:\/\/[^"\s]*(?:github\.io|therjlabs\.com)/)
    expect(source).toContain('%SITE_URL%')
    const html = fillSiteUrl(source)
    expect(html).not.toContain('%SITE_URL%')
    expect(attr(html, /<link rel="canonical" href="([^"]+)"/)).toBe(HOME_URL)
    expect(attr(html, /<meta property="og:image" content="([^"]+)"/)).toBe(
      `${HOME_URL}og-image.png`,
    )
  })
})

describe('app page', () => {
  const html = fillSiteUrl(readFileSync('index.html', 'utf8'))

  it('links every topic page for crawlers that do not run JavaScript', () => {
    const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? ''
    for (const p of PAGES) expect(noscript).toContain(`<a href="/${p.slug}/">${p.name}</a>`)
    expect(html).not.toContain('%TOPIC_LINKS%')
  })

  it('leads with what people search for, short enough to show whole in results', () => {
    const title = attr(html, /<title>([^<]+)<\/title>/) ?? ''
    expect(title).toMatch(/^Online Notepad\b/)
    expect(title).toContain('Blankleaf')
    expect(title.length).toBeLessThanOrEqual(60)
    const description = attr(html, /<meta\s+name="description"\s+content="([^"]+)"/) ?? ''
    expect(description).toMatch(/online notepad/i)
    expect(description.length).toBeGreaterThanOrEqual(70)
    expect(description.length).toBeLessThanOrEqual(160)
  })

  it('lists the features the topic pages cover', () => {
    const data = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1]
    const features: string[] = JSON.parse(data ?? '{}').featureList ?? []
    for (const want of [
      'Compare two texts side by side',
      'Mermaid diagrams',
      'Math with LaTeX',
      'Password-locked encrypted notes',
      'Version history',
    ])
      expect(features).toContain(want)
  })
})

describe('search engine verification', () => {
  it('names the Google Search Console owner of the custom domain', () => {
    const html = readFileSync('index.html', 'utf8')
    expect(html).toContain(
      '<meta name="google-site-verification" content="_B6rCfUExJuUpO2fCIyRpBPxuJy4Jw20eJA3wjcbzVU" />',
    )
  })
})

describe('search landing pages', () => {
  it('have unique, search-friendly titles and descriptions', () => {
    for (const { title, description } of PAGES) {
      expect(title.length, title).toBeLessThanOrEqual(60)
      expect(description.length, description).toBeGreaterThanOrEqual(70)
      expect(description.length, description).toBeLessThanOrEqual(160)
    }
    expect(new Set(PAGES.map((p) => p.title)).size).toBe(PAGES.length)
    expect(new Set(PAGES.map((p) => p.description)).size).toBe(PAGES.length)
    expect(new Set(PAGES.map((p) => p.slug)).size).toBe(PAGES.length)
  })

  it.each(rendered.map((r) => [r.page.slug, r.html]))('%s is a complete page', (slug, html) => {
    const url = `${HOME_URL}${slug}/`
    expect(html).toMatch(/^<!doctype html>/)
    expect(html).toContain('<html lang="en">')
    expect(html.match(/<h1[ >]/g)).toHaveLength(1)
    expect(attr(html, /<link rel="canonical" href="([^"]+)"/)).toBe(url)
    expect(attr(html, /<meta property="og:url" content="([^"]+)"/)).toBe(url)
    expect(html).toContain('name="viewport"')
    expect(html).toContain('summary_large_image')
    expect(html).toContain('href="/">Open Blankleaf')
  })

  it('carry valid structured data', () => {
    for (const { page, html } of rendered) {
      const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/gs)]
      expect(blocks.length, page.slug).toBeGreaterThan(0)
      for (const b of blocks) expect(() => JSON.parse(b[1])).not.toThrow()
    }
  })

  it('the FAQ schema matches the questions on the page', () => {
    const faq = rendered.find((r) => r.page.slug === 'faq')!
    const json =
      /<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"FAQPage".+?)<\/script>/s.exec(
        faq.html,
      )
    const data = JSON.parse(json![1])
    expect(data.mainEntity.map((q: { name: string }) => q.name)).toEqual(
      faq.page.faq!.map((q) => q.q),
    )
    expect(faq.page.faq!.length).toBeGreaterThanOrEqual(8)
  })

  it('only link to pages that exist', () => {
    const known = new Set(['/', ...PAGES.map((p) => `/${p.slug}/`)])
    for (const { html } of rendered)
      for (const [, href] of html.matchAll(/<a [^>]*href="(\/[^/"][^"]*|\/)"/g))
        expect(known, href).toContain(href)
  })

  it('escape text safely', () => {
    const html = renderPage({ ...PAGES[0], intro: 'a <b> & "c"' })
    expect(html).toContain('a &lt;b&gt; &amp; &quot;c&quot;')
  })
})

describe('sitemap', () => {
  it('lists the app and every page', () => {
    const xml = renderSitemap()
    expect(xml).toContain(`<loc>${HOME_URL}</loc>`)
    for (const p of PAGES) expect(xml).toContain(`<loc>${HOME_URL}${p.slug}/</loc>`)
  })

  it('dates the app by the build, and each page by when its words last changed', () => {
    const xml = renderSitemap(new Date('2026-12-24T23:30:00Z'))
    expect(xml).toContain(`<loc>${HOME_URL}</loc>\n    <lastmod>2026-12-24</lastmod>`)
    for (const p of PAGES)
      expect(xml).toContain(`<loc>${HOME_URL}${p.slug}/</loc>\n    <lastmod>${p.updated}</lastmod>`)
  })
})

/**
 * Each page's words as they were on its `updated` date. A page whose words change fails here:
 * set its `updated` to the day it goes live, and its fingerprint below to the one this prints.
 */
const WORDS_AS_DATED: Record<string, string> = {
  features: 'b006f06f',
  faq: '43919c60',
  'notepad-with-tabs': 'cdd17ca3',
  'markdown-notepad': 'dbda302f',
  'online-notepad-no-sign-up': 'c68ec948',
  'online-scratchpad': 'f7a50a60',
  'json-formatter-notepad': 'ae531cfc',
  'compare-text-online': '939b069b',
  'mermaid-diagram-editor': '2734f91f',
  'math-notepad-latex': '5cb0d618',
  'code-notepad': 'ced41a75',
  'encrypted-notepad': 'b0a35149',
  'share-text-online': 'f72d14b4',
}

describe('topic pages', () => {
  it('has a page for each feature people search for', () => {
    expect(PAGES.map((p) => p.slug)).toEqual(
      expect.arrayContaining([
        'compare-text-online',
        'mermaid-diagram-editor',
        'math-notepad-latex',
        'code-notepad',
        'encrypted-notepad',
        'share-text-online',
      ]),
    )
  })

  it.each([
    ['online-scratchpad', /scratchpad/i],
    ['online-scratchpad', /temporary notes/i],
    ['encrypted-notepad', /secure notes online/i],
  ])('%s answers searches for %s in its title and text', (slug, words) => {
    const p = PAGES.find((x) => x.slug === slug)
    expect(p?.title).toMatch(words)
    expect(`${p?.h1} ${p?.intro}`).toMatch(words)
  })

  it('gives every page its own title, description and heading', () => {
    for (const key of ['slug', 'title', 'description', 'h1'] as const)
      expect(new Set(PAGES.map((p) => p[key])).size).toBe(PAGES.length)
  })

  it('keeps titles and descriptions short enough for search results', () => {
    for (const p of PAGES) {
      expect(p.title.length, p.slug).toBeLessThanOrEqual(60)
      expect(p.description.length, p.slug).toBeLessThanOrEqual(160)
    }
  })
})

describe('page dates', () => {
  it.each(PAGES.map((p) => [p.slug, p] as const))('%s is dated by its current words', (_, p) => {
    expect(p.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const { slug, updated, ...words } = p
    void slug
    void updated
    const fingerprint = createHash('sha256').update(JSON.stringify(words)).digest('hex').slice(0, 8)
    expect(fingerprint, `${p.slug} changed: update its date, then its fingerprint`).toBe(
      WORDS_AS_DATED[p.slug],
    )
  })
})

describe('robots.txt', () => {
  it('lets every search engine in and points it at the sitemap', () => {
    expect(renderRobots()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${HOME_URL}sitemap.xml\n`)
  })
})

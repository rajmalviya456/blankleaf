import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { noteToHtml } from './noteHtml'

const note = (patch: Partial<Note>): Note => ({
  ...newNoteDraft(1, DEFAULT_SETTINGS),
  title: 'Plan',
  ...patch,
})
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

/** The page's style for `selector` (outside any @media), as the browser reads it. */
function styleOf(doc: Document, selector: string) {
  const style = document.createElement('style')
  style.textContent = doc.querySelector('style')!.textContent
  document.head.append(style)
  const rules = [...style.sheet!.cssRules]
  style.remove()
  return rules.find(
    (r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText === selector,
  )?.style
}

describe('export as a web page', () => {
  it('is a complete, self-contained page titled after the note', async () => {
    const html = await noteToHtml(note({ content: 'hello' }))
    expect(html).toMatch(/^<!doctype html>/i)
    const doc = parse(html)
    expect(doc.title).toBe('Plan')
    expect(doc.documentElement.lang).toBe('en')
    expect(doc.querySelector('meta[charset]')).not.toBeNull()
    expect(doc.querySelector('style')).not.toBeNull()
    expect(doc.querySelectorAll('script, link[rel="stylesheet"]')).toHaveLength(0)
  })

  it('formats Markdown', async () => {
    const doc = parse(
      await noteToHtml(
        note({
          mode: 'markdown',
          content:
            '# Big\n\n**bold**\n\n- [x] done\n\n| a |\n|---|\n| 1 |\n\n```js\nconst x = 1\n```',
        }),
      ),
    )
    expect(doc.querySelector('h1')?.textContent).toBe('Big')
    expect(doc.querySelector('strong')?.textContent).toBe('bold')
    expect(doc.querySelector('table')).not.toBeNull()
    expect(doc.querySelector<HTMLInputElement>('input[type=checkbox]')?.disabled).toBe(true)
    expect(doc.querySelector('.hljs-keyword')?.textContent).toBe('const')
  })

  it('scrolls a wide table inside its box, not past the page’s edge', async () => {
    const doc = parse(
      await noteToHtml(note({ mode: 'markdown', content: '| a | b |\n|---|---|\n| 1 | 2 |' })),
    )
    expect(doc.querySelector('.md-table > table')).not.toBeNull()
    expect(styleOf(doc, '.md-table')?.overflowX).toBe('auto')
    // The table itself stays a table (shown as a block, it can lose its rows and columns).
    expect(styleOf(doc, 'table')?.display).toBe('')
    expect(styleOf(doc, 'table')?.overflowX).toBe('')
  })

  it('keeps plain text exactly as written', async () => {
    const doc = parse(await noteToHtml(note({ content: 'a\n   b <c> & d' })))
    expect(doc.querySelector('h1')?.textContent).toBe('Plan')
    expect(doc.querySelector('pre')?.textContent).toBe('a\n   b <c> & d')
  })

  it('can’t be used to smuggle in scripts', async () => {
    const doc = parse(
      await noteToHtml(
        note({
          title: '</title><script>alert(1)</script>',
          mode: 'markdown',
          content:
            '<script>alert(2)</script>\n\n<img src=x onerror=alert(3)>\n\n[x](javascript:alert(4))',
        }),
      ),
    )
    expect(doc.querySelectorAll('script')).toHaveLength(0)
    expect(doc.documentElement.innerHTML).not.toMatch(/onerror|javascript:/i)
    expect(doc.title).toBe('</title><script>alert(1)</script>')
  })
})

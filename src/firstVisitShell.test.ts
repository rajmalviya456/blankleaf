import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../tests/media'
import { WELCOME_CONTENT } from './domain/defaults'
import { takeShareEntry } from './features/share/shareEntry'
import { THEME_COLOR } from './lib/theme'

const html = readFileSync(resolve('index.html'), 'utf8')
const script = /<script>\s*(\/\/ Set the theme[\s\S]*?)<\/script>/.exec(html)![1]

describe('the instant first paint on a first visit', () => {
  it('shows the start of the real welcome note, word for word', () => {
    const m = /<pre class="np-shell-welcome"[^>]*>([\s\S]*?)<\/pre>/.exec(html)
    expect(m).not.toBeNull()
    // Browsers drop one line break right after <pre>, as the formatter knows.
    const shown = m![1]
      .replace(/^\n/, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
    expect(shown.length).toBeGreaterThan(150)
    expect(WELCOME_CONTENT.startsWith(shown)).toBe(true)
  })

  it('is only for browsers that haven’t opened Blankleaf before', () => {
    expect(html).toMatch(/localStorage\.getItem\('blankleaf:theme'\)/)
    expect(html).toMatch(/dataset\.firstVisit/)
  })

  describe('as the inline script decides it', () => {
    let media: ReturnType<typeof stubMedia>
    beforeEach(() => (media = stubMedia()))
    afterEach(() => {
      media.restore()
      delete document.documentElement.dataset.firstVisit
      history.replaceState(null, '', location.pathname)
      sessionStorage.clear()
      localStorage.clear()
    })

    it('shows the welcome note to a browser with nothing saved', () => {
      new Function(script)()
      expect(document.documentElement.dataset.firstVisit).toBe('1')
    })

    it('not for a share link: that opens the share page, not the notepad', () => {
      history.replaceState(null, '', '#/s/abc123')
      new Function(script)()
      expect(document.documentElement.dataset.firstVisit).toBeUndefined()
    })

    it('nor on reloading the share page, once the link has left the address bar', () => {
      // The share page keeps its link for this tab, out of the address bar.
      history.replaceState(null, '', `#/s/${'A'.repeat(43)}.${(1e10).toString(36)}.n`)
      expect(takeShareEntry()?.kind).toBe('link')
      expect(location.hash).toBe('')
      new Function(script)()
      expect(document.documentElement.dataset.firstVisit).toBeUndefined()
    })
  })
})

describe('the theme before any code loads', () => {
  it('runs the inline theme script, setting the page and the browser bar colour', () => {
    const bar = document.createElement('meta')
    bar.name = 'theme-color'
    bar.content = '#111318'
    document.head.append(bar)
    localStorage.setItem('blankleaf:theme', 'light')
    new Function(script)()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(bar.content).toBe('#ffffff')
    expect(THEME_COLOR.light).toBe('#ffffff')
    expect(THEME_COLOR.dark).toBe('#111318')
    bar.remove()
    localStorage.clear()
  })
})

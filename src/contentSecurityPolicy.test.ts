import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const html = readFileSync(resolve('index.html'), 'utf8')
const meta = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/.exec(html)
/** Each directive's sources, by name. */
const policy = new Map(
  (meta?.[1] ?? '')
    .split(';')
    .map((d) => d.trim().split(/\s+/))
    .filter((d) => d[0])
    .map(([name, ...sources]) => [name, sources]),
)

describe('the page’s Content-Security-Policy', () => {
  it('is in the page', () => {
    expect(meta).not.toBeNull()
  })

  it('runs only Blankleaf’s own scripts, and the inline one before first paint, as it is now', () => {
    // Parsed as the browser parses it, so the script's text is exactly what it hashes.
    const page = new DOMParser().parseFromString(html, 'text/html')
    // Scripts the browser runs: not a src one, not data (the search engines' JSON-LD).
    const inline = [...page.querySelectorAll('script:not([src])')]
      .filter((s) => !s.getAttribute('type') || s.getAttribute('type') === 'module')
      .map((s) => s.textContent ?? '')
    expect(inline).toHaveLength(1)
    const hash = `'sha256-${createHash('sha256').update(inline[0], 'utf8').digest('base64')}'`
    // Changed the inline script? Put this hash in index.html's policy in place of the old one.
    expect(policy.get('script-src')).toEqual(["'self'", hash])
  })

  it('loads no plugins, keeps relative links on this site, and reaches the sharing service', () => {
    expect(policy.get('default-src')).toEqual(["'self'"])
    expect(policy.get('object-src')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'none'"])
    expect(policy.get('connect-src')).toEqual(
      expect.arrayContaining(["'self'", 'https://0.peerjs.com', 'wss://0.peerjs.com']),
    )
    // Pictures come from the app itself (notes' outside images become links).
    expect(policy.get('img-src')).toEqual(["'self'", 'data:', 'blob:'])
  })
})

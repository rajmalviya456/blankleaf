/** Touch-sized CSS goes by the same test as the app's touch layouts (src/lib/media.ts). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TOUCH_QUERY } from '../lib/media'

const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
/** The body of each `@media <query> { … }` block for a query (one level of nested rules). */
const blocks = (query: string) =>
  [...css.matchAll(/@media\s*([^{]+)\{((?:[^{}]*\{[^}]*\})*[^{}]*)\}/g)]
    .filter((m) => m[1].trim() === query)
    .map((m) => m[2])

describe('touch-sized CSS', () => {
  it('applies on any touch screen, a touch laptop with a trackpad too', () => {
    expect(TOUCH_QUERY).toBe('(any-pointer: coarse)')
    expect(css).not.toMatch(/@media\s*\(pointer:\s*coarse\)/)
    expect(blocks(TOUCH_QUERY).join('')).toMatch(/\.cm-md-fold/)
  })

  it('gives completion rows a 44px target', () => {
    const rows = blocks(TOUCH_QUERY).find((b) => b.includes('cm-tooltip-autocomplete'))
    expect(rows).toMatch(/min-height:\s*44px/)
  })

  it('gives spelling fixes a 44px target', () => {
    const rows = blocks(TOUCH_QUERY).find((b) => b.includes('np-spell-tip'))
    expect(rows).toMatch(/\.np-spell-tip button\s*\{[^}]*min-height:\s*44px/)
  })
})

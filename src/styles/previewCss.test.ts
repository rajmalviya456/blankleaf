/** The Markdown preview's own CSS, on screen. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')

/** The declarations of the rule for `selector` written outside any @media block. */
function topLevelRule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start))
}

// A long link or word wraps, as on paper, rather than making a 320px-wide preview scroll
// sideways (WCAG 1.4.10).
it('wraps a long link or word in the preview, on screen too', () => {
  expect(topLevelRule('.md-preview')).toMatch(/overflow-wrap:\s*anywhere/)
})

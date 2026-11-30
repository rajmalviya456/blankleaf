/** The page itself never moves: the note, the lists and the dialogs do their own scrolling. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
/** The rule that sizes the page to the window (the test setup leaves CSS out). */
const pageRule = /(?:^|\n)html,\s*body,\s*#root\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''

describe('the page', () => {
  it('is found in index.css', () => {
    expect(pageRule).toMatch(/overflow:\s*hidden;/)
  })

  it('doesn’t pull to refresh: a note pulled down past its top mustn’t reload the app', () => {
    expect(pageRule).toMatch(/overscroll-behavior-y:\s*none;/)
  })
})

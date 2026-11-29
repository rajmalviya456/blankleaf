/**
 * WCAG 2.1 AA contrast for the colour tokens, in both themes: text colours need 4.5:1 and the
 * field outline 3:1 on every surface they're drawn on. A token change that breaks this fails
 * here, before anyone has to spot it in a screenshot.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACCENTS } from '../domain/accents'
import { accentShade, contrast } from '../lib/color'

// The test setup leaves CSS out of imports, so read the file itself (tests run from the root).
const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')

/** The `--name: #hex` tokens (#rrggbb, or #rrggbbaa) in the first block opened by `selector`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6}(?:[0-9a-f]{2})?)\s*;/gi)].map((m) => [
      m[1],
      m[2],
    ]),
  )
}

/** The see-through colour `top` (#rrggbbaa) painted over the solid `base`. */
function over(top: string, base: string): string {
  const alpha = parseInt(top.slice(7, 9), 16) / 255
  const channel = (i: number) =>
    Math.round(
      parseInt(top.slice(i, i + 2), 16) * alpha + parseInt(base.slice(i, i + 2), 16) * (1 - alpha),
    )
      .toString(16)
      .padStart(2, '0')
  return `#${channel(1)}${channel(3)}${channel(5)}`
}

const SURFACES = ['bg', 'bg-elev', 'bg-sunken', 'bg-hover']
const TEXT = ['fg', 'fg-muted', 'fg-faint', 'accent', 'danger', 'warn', 'ok']
const SYNTAX = Object.keys(tokens(':root')).filter((name) => name.startsWith('syn-'))

describe.each([
  ['light', ':root'],
  ['dark', ":root[data-theme='dark']"],
] as const)('%s theme', (theme, selector) => {
  const t = tokens(selector)

  it.each(TEXT)('--%s text is readable (4.5:1) on every surface', (name) => {
    const low = SURFACES.map((s) => ({ s, ratio: contrast(t[name], t[s]) })).filter(
      (r) => r.ratio < 4.5,
    )
    expect(low, `--${name} ${t[name]}`).toEqual([])
  })

  it('text field outlines stand out (3:1) on every surface', () => {
    for (const s of SURFACES) expect(contrast(t['border-field'], t[s])).toBeGreaterThanOrEqual(3)
  })

  // Code is drawn on the editor and every other surface (code blocks are --bg-sunken), and on
  // the line with the cursor: the accent's soft tint over the editor, in whichever accent is
  // chosen (src/lib/theme.ts gives a chosen accent the tint `24`).
  const cursorLines = [
    t['accent-soft'],
    ...ACCENTS.filter((a) => a.value).map((a) => `${accentShade(a.value, theme)}24`),
  ].map((tint) => over(tint, t.bg))

  it.each(SYNTAX)('--%s code is readable (4.5:1) wherever code is shown', (name) => {
    const behind = [...SURFACES.map((s) => t[s]), ...cursorLines]
    const low = behind.map((b) => ({ b, ratio: contrast(t[name], b) })).filter((r) => r.ratio < 4.5)
    expect(low, `--${name} ${t[name]}`).toEqual([])
  })
})

it('prints with the light colours, whatever the theme', () => {
  const light = tokens(':root')
  const print = tokens("  :root[data-theme='dark']")
  for (const name of [...SURFACES, ...TEXT, ...SYNTAX]) expect(print[name], name).toBe(light[name])
})

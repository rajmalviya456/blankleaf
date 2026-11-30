/**
 * WCAG 2.1 AA contrast for the colour tokens, in both themes: text colours need 4.5:1 and the
 * field outline 3:1 on every surface they're drawn on. A token change that breaks this fails
 * here, before anyone has to spot it in a screenshot.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACCENTS } from '../domain/accents'
import { DEFAULT_SETTINGS } from '../domain/defaults'
import { ACCENT_TINT, accentShade, contrast } from '../lib/color'
import { applySettingsToDocument } from '../lib/theme'

// The test setup leaves CSS out of imports, so read the file itself (tests run from the root).
const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')

const editorTheme = readFileSync(join(process.cwd(), 'src/features/editor/theme.ts'), 'utf8')

const appearance = readFileSync(
  join(process.cwd(), 'src/features/settings/sections/AppearanceSection.tsx'),
  'utf8',
)

/** The colour tokens one part of the editor theme is given: { color: 'fg', … }. */
function editorColours(selector: string): Record<string, string> {
  const start = editorTheme.indexOf(`'${selector}': {`)
  if (start < 0) return {}
  const body = editorTheme.slice(start, editorTheme.indexOf('}', start))
  return Object.fromEntries(
    [...body.matchAll(/(\w+): 'var\(--([\w-]+)\)'/g)].map((m) => [m[1], m[2]]),
  )
}

/**
 * Every class list in the components that fills with --danger, and the text colour it sets
 * (text-ui-* is a size, not a colour).
 */
const dangerFills = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
  .flatMap((file) =>
    [
      ...readFileSync(join(process.cwd(), 'src', file), 'utf8').matchAll(
        /['"`]([^'"`]*\bbg-danger(?![\w/-])[^'"`]*)['"`]/g,
      ),
    ].map((m) => ({ file, text: /(?:^|\s)text-(?!ui-)([a-z][\w-]*)/.exec(m[1])?.[1] })),
  )

/**
 * The `--name: #hex` tokens (#rrggbb, or #rrggbbaa) in the first block opened by `selector`. A
 * `var(--chosen, #hex)` token counts as its own colour, the #hex.
 */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries(
    [
      ...body.matchAll(
        /--([\w-]+):\s*(?:var\(--[\w-]+,\s*)?(#[0-9a-f]{6}(?:[0-9a-f]{2})?)\)?\s*;/gi,
      ),
    ].map((m) => [m[1], m[2]]),
  )
}

/** What `--name` is set to in the first block opened by `selector`, as written. */
function declared(selector: string, name: string): string | undefined {
  const start = css.indexOf(`${selector} {`)
  const body = css.slice(start, css.indexOf('\n}', start))
  return new RegExp(`--${name}:\\s*([^;]+);`).exec(body)?.[1]
}

/** A value with each var(--name, fallback) in it taken from <html>'s own style, as a page would. */
const fromRoot = (value: string) =>
  value.replace(
    /var\((--[\w-]+),\s*([^)]+)\)/g,
    (_, name: string, fallback: string) =>
      document.documentElement.style.getPropertyValue(name).trim() || fallback.trim(),
  )

/** The declarations of the first rule written for exactly `selector`. */
function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start))
}

/** The see-through colour `top` (#rrggbbaa) painted over the solid `base`; a solid `top` hides it. */
function over(top: string, base: string): string {
  if (top.length === 7) return top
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

  // Danger buttons (Delete, Clear all data): their label on the danger fill, wherever there's one.
  it('a danger button’s label is readable (4.5:1) on its fill', () => {
    expect(dangerFills.length, 'buttons filled with --danger').toBeGreaterThan(0)
    const low = dangerFills
      .map(({ file, text }) => ({
        file,
        text,
        ratio: text === 'white' ? contrast('#ffffff', t.danger) : contrast(t[text!], t.danger),
      }))
      .filter((r) => !(r.ratio >= 4.5))
    expect(low, `--danger ${t.danger}`).toEqual([])
  })

  // Tailwind's reset draws a placeholder in the field's text colour at half strength: one rule
  // gives every field's placeholder a colour that reads, so none can be left out.
  it('placeholder text is readable (4.5:1) on every surface', () => {
    const token = /color:\s*var\(--([\w-]+)\)/.exec(rule('  ::placeholder'))?.[1]
    const low = SURFACES.map((s) => {
      const colour = token ? t[token] : over(`${t.fg}80`, t[s])
      return { s, colour, ratio: contrast(colour, t[s]) }
    }).filter((r) => r.ratio < 4.5)
    expect(low).toEqual([])
  })

  it('text field outlines stand out (3:1) on every surface', () => {
    for (const s of SURFACES) expect(contrast(t['border-field'], t[s])).toBeGreaterThanOrEqual(3)
  })

  // Find's Aa, ab and .* show "on" with an edge, not by colour alone (the on and off letters
  // are about 1.1:1 apart): the edge stands out from the Find field they sit in.
  it('a pressed find option’s edge stands out (3:1) from the Find field', () => {
    const edge = /box-shadow:[^;]*var\(--([\w-]+)\)/.exec(
      rule(".np-find-opt[aria-pressed='true']"),
    )?.[1]
    const field = /background:\s*var\(--([\w-]+)\)/.exec(rule('.np-find-field'))?.[1]
    expect(edge, 'pressed edge').toBeDefined()
    expect(field, 'field background').toBeDefined()
    expect(contrast(t[edge!], t[field!])).toBeGreaterThanOrEqual(3)
  })

  // A filled button is accent or danger all over, and a switch is accent when on: the outline
  // drawn inside everything else would be the fill's own colour there. Theirs has to stand out
  // from what it's drawn on, in any accent: around them, that's a surface or the share page's
  // accent-tinted banner.
  it('focus on a filled button or a switch stands out (3:1) from what’s around it', () => {
    const own = rule(":is(.bg-accent, .bg-danger, [role='switch']):focus-visible")
    const ring = /outline:[^;]*var\(--([\w-]+)\)/.exec(rule(':focus-visible'))?.[1]
    const offset = /outline-offset:\s*(-?[\d.]+)px/.exec(own || rule(':focus-visible'))?.[1]
    expect(ring, 'focus outline colour').toBe('accent')
    const accents = [
      [t.accent, t['accent-soft']],
      ...ACCENTS.filter((a) => a.value)
        .map((a) => accentShade(a.value, theme))
        .map((a) => [a, `${a}${ACCENT_TINT}`]),
    ]
    const low = accents.flatMap(([accent, tint]) => {
      const around =
        Number(offset) > 0 ? [...SURFACES.map((s) => t[s]), over(tint, t.bg)] : [accent, t.danger]
      return around
        .map((b) => ({ accent, b, ratio: contrast(accent, b) }))
        .filter((r) => r.ratio < 3)
    })
    expect(low, `outline-offset ${offset}px`).toEqual([])
  })

  // The accent swatches (Settings → Appearance) are filled with the colours they offer, the
  // chosen one ringed. Focus is its own edge: outside that ring, past a gap, so it's drawn on the
  // surface (3:1) and never on a swatch's fill or the ring; or, drawn closer, 3:1 on every fill.
  it('focus on an accent swatch stands out (3:1), in every accent', () => {
    // Its own rule, or the outline everything else has (drawn inside, in the accent).
    const own = /outline:[^;]*var\(/.test(rule('.np-swatch:focus-visible'))
      ? rule('.np-swatch:focus-visible')
      : rule(':focus-visible')
    const colour = /outline:[^;]*var\(--([\w-]+)\)/.exec(own)![1]
    const offset = Number(/outline-offset:\s*(-?[\d.]+)px/.exec(own)?.[1] ?? 0)
    const classes = /className="(np-swatch[^"]*)"/.exec(appearance)![1]
    // Tailwind's ring-offset-2 is 2px, and the chosen one's ring-2 2px past that.
    const ring =
      Number(/(?:^|\s)ring-offset-(\d+)/.exec(classes)?.[1] ?? 0) +
      Number(/aria-checked:ring-(\d+)/.exec(classes)?.[1] ?? 0)
    const blue = /background: a\.value \|\| '(#[0-9a-f]{6})'/i.exec(appearance)![1]
    const fills = ACCENTS.map((a) => a.value || blue)
    const colours =
      colour === 'accent'
        ? [t.accent, ...ACCENTS.filter((a) => a.value).map((a) => accentShade(a.value, theme))]
        : [t[colour]]
    const behind = [...SURFACES.map((s) => t[s]), ...(offset > ring ? [] : fills)]
    const low = colours.flatMap((c) =>
      behind.map((b) => ({ c, b, ratio: contrast(c, b) })).filter((r) => r.ratio < 3),
    )
    expect(low, `outline --${colour} at ${offset}px, the chosen ring to ${ring}px`).toEqual([])
  })

  // The accent in the theme's own shade and in each one Settings offers, with its soft tint
  // (src/lib/theme.ts gives a chosen accent the tint `24`): the same order in both.
  const shades = [
    t.accent,
    ...ACCENTS.filter((a) => a.value).map((a) => accentShade(a.value, theme)),
  ]
  const tints = [t['accent-soft'], ...shades.slice(1).map((a) => `${a}${ACCENT_TINT}`)]

  // Code is drawn on the editor and every other surface (code blocks are --bg-sunken), and on
  // the line with the cursor: the accent's soft tint over the editor, in whichever accent is
  // chosen.
  const cursorLines = tints.map((tint) => over(tint, t.bg))

  // Selected text in the editor (the editor has the cursor) lies under the line's tint too.
  const selectedLines = tints.map((tint) => over(tint, over(t.selection, t.bg)))

  // Selected text, anywhere: on every surface, and on the line with the cursor in the editor.
  it.each([...TEXT, ...SYNTAX])('--%s is readable (4.5:1) when it’s selected', (name) => {
    const behind = [...SURFACES.map((s) => over(t.selection, t[s])), ...selectedLines]
    const low = behind.map((b) => ({ b, ratio: contrast(t[name], b) })).filter((r) => r.ratio < 4.5)
    expect(low, `--${name} ${t[name]} on --selection ${t.selection}`).toEqual([])
  })

  // A chosen accent as text: links on selected text, and the accent on its own tint (the rail's
  // chosen button, a link on the line with the cursor). Every accent reads at 4.5:1 there too.
  it('every chosen accent reads (4.5:1) on selected text and on its own tint', () => {
    const chosen = ACCENTS.filter((a) => a.value).map((a) => accentShade(a.value, theme))
    const low = chosen.flatMap((accent) =>
      [
        ...SURFACES.map((s) => over(t.selection, t[s])),
        ...SURFACES.map((s) => over(`${accent}${ACCENT_TINT}`, t[s])),
      ]
        .map((b) => ({ accent, b, ratio: Number(contrast(accent, b).toFixed(2)) }))
        .filter((r) => r.ratio < 4.5),
    )
    expect(low).toEqual([])
  })

  // The accent's tint marks the row a menu or list is on, the current note, the palette's
  // choice: the text in them (a red Move to Trash, faint details) still reads, in every accent,
  // on the page and on a menu.
  it.each(TEXT.filter((n) => n !== 'accent'))(
    '--%s text is readable (4.5:1) on the accent’s tint, in every accent',
    (name) => {
      const behind = tints.flatMap((tint) => [over(tint, t.bg), over(tint, t['bg-elev'])])
      const low = behind
        .map((b) => ({ b, ratio: contrast(t[name], b) }))
        .filter((r) => r.ratio < 4.5)
      expect(low, `--${name} ${t[name]}`).toEqual([])
    },
  )

  // Find's Aa, ab and .* are words: pressed, they still read (4.5:1) in every accent.
  it('a pressed find option’s label is readable (4.5:1), in every accent', () => {
    const pressed = rule(".np-find-opt[aria-pressed='true']")
    const text = /(?:^|[\s;{])color:\s*var\(--([\w-]+)\)/.exec(pressed)![1]
    const fill = /background:\s*var\(--([\w-]+)\)/.exec(pressed)?.[1]
    const field = /background:\s*var\(--([\w-]+)\)/.exec(rule('.np-find-field'))![1]
    const low = shades
      .map((accent, i) => {
        const colour = text === 'accent' ? accent : t[text]
        const tint = fill === 'accent-soft' ? tints[i] : fill ? t[fill] : t[field]
        const b = over(tint, t[field])
        return { colour, b, ratio: contrast(colour, b) }
      })
      .filter((r) => r.ratio < 4.5)
    expect(low, `--${text} on ${fill ? `--${fill}` : 'nothing'}`).toEqual([])
  })

  // The match the cursor is on is selected too. From the Find field, the editor's selection is
  // --bg-hover under it; from the editor, it's --selection under the line with the cursor's
  // tint. Text, links and code on it still read, in every accent.
  it('text, links and code are readable (4.5:1) on the current find match, wherever it is', () => {
    const current = (under: string) => over(t['find-current'], under)
    const low = shades.flatMap((accent, i) =>
      [current(t['bg-hover']), current(cursorLines[i]), current(selectedLines[i])].flatMap((b) =>
        [t.fg, t['fg-faint'], accent, ...SYNTAX.map((n) => t[n])]
          .map((c) => ({ c, b, ratio: contrast(c, b) }))
          .filter((r) => r.ratio < 4.5),
      ),
    )
    expect(low, `--find-current ${t['find-current']}`).toEqual([])
  })

  it.each(SYNTAX)('--%s code is readable (4.5:1) wherever code is shown', (name) => {
    const behind = [...SURFACES.map((s) => t[s]), ...cursorLines]
    const low = behind.map((b) => ({ b, ratio: contrast(t[name], b) })).filter((r) => r.ratio < 4.5)
    expect(low, `--${name} ${t[name]}`).toEqual([])
  })

  // The editor's tooltips (a JSON error, say) and the … that stands for folded code: CodeMirror
  // draws them light grey in either theme unless the editor theme gives them the app's colours.
  it.each(['.cm-tooltip', '.cm-foldPlaceholder'])(
    'the editor’s %s is in the app’s colours, readable (4.5:1)',
    (selector) => {
      const { backgroundColor, color } = editorColours(selector)
      expect(backgroundColor, 'background').toBeDefined()
      expect(color, 'text').toBeDefined()
      expect(contrast(t[color], t[backgroundColor])).toBeGreaterThanOrEqual(4.5)
    },
  )

  // Find tints the matches under their text: the text and code on them still have to read, on
  // the other matches and on the one the cursor is on.
  it.each(['find-match', 'find-current'])('text and code are readable (4.5:1) on --%s', (name) => {
    const behind = over(t[name], t.bg)
    const low = ['fg', ...SYNTAX]
      .map((n) => ({ n, ratio: contrast(t[n], behind) }))
      .filter((r) => r.ratio < 4.5)
    expect(low, `--${name} ${behind}`).toEqual([])
  })

  // With both tints that light (or dark), the match the cursor is on is told from the others by
  // its edge: 3:1 against the editor, and against another match right beside it.
  it('the current find match’s edge stands out (3:1) from the editor and the other matches', () => {
    for (const b of [t.bg, over(t['find-match'], t.bg), over(t['find-match-ring'], t.bg)])
      expect(contrast(t['find-current-ring'], b), `on ${b}`).toBeGreaterThanOrEqual(3)
  })
})

it('prints with the light colours, whatever the theme', () => {
  const light = tokens(':root')
  const print = tokens("  :root[data-theme='dark']")
  const find = ['find-match', 'find-match-ring', 'find-current', 'find-current-ring']
  for (const name of [...SURFACES, ...TEXT, 'danger-fg', ...SYNTAX, ...find])
    expect(print[name], name).toBe(light[name])
})

// A chosen accent is light on paper too: links and task boxes in the shade the light theme gives
// it, which reads on white. (One set on <html> itself would beat the print rules.)
it.each(ACCENTS.filter((a) => a.value))(
  'prints $label links in their light shade (4.5:1 on white), whatever the theme',
  ({ value }) => {
    const root = document.documentElement
    applySettingsToDocument({ ...DEFAULT_SETTINGS, theme: 'dark', accent: value }, false, false)
    const printed =
      root.style.getPropertyValue('--accent') ||
      fromRoot(declared("  :root[data-theme='dark']", 'accent') ?? '')
    root.removeAttribute('style')
    root.removeAttribute('data-theme')
    expect(contrast(printed, '#ffffff'), printed).toBeGreaterThanOrEqual(4.5)
    expect(printed).toBe(accentShade(value, 'light'))
  },
)

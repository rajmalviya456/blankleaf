/**
 * The words in a stretch of text worth spell checking, with their positions. Code, math, links,
 * addresses, acronyms, camelCase names and words joined to digits are left out: they're
 * spelled the way they are on purpose. So are words in scripts there's no dictionary for.
 */
export interface Word {
  word: string
  from: number
  to: number
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const SKIP = [
  // Inline code, and math: $$x^2$$ (over lines, not past a blank one) or $x^2$, whose $ hug the
  // formula with no digit after, so prices like $5 and $10 stay words. One pattern: a $ in code
  // is code.
  /`[^`\n]+`|\$\$(?:[^\n]|\n(?!\s*\n))+?\$\$|\$(?!\s)(?:[^$\n]*?[^\s$])?\$(?!\d)/g,
  /\b(?:https?:\/\/|www\.)[^\s<>()]+/g, // web addresses
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, // email addresses
  /\]\([^)\s]*\)/g, // a Markdown link's target
  /\[\[[^[\]\n]*\]\]/g, // [[note links]]
]
/**
 * A word in the letters the dictionaries are written in: all Latin (languages.ts). Russian,
 * Greek or Chinese words have no dictionary here, so they're left alone.
 */
const WORD = /\p{Script=Latin}[\p{Script=Latin}\p{M}'’]*/gu

/** Whether `pos` is inside a fenced code block, counting the fences before it. */
export function startsInFence(text: string, pos: number): boolean {
  let fence: string | null = null
  let at = 0
  for (const line of text.slice(0, pos).split('\n')) {
    if (at + line.length >= pos) break
    const f = FENCE.exec(line)
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null
    } else if (f) fence = f[1]
    at += line.length + 1
  }
  return fence !== null
}

/** Ranges (relative to `text`) that aren't prose, sorted by start. */
function skipped(text: string, inFence: boolean): [number, number][] {
  const ranges: [number, number][] = []
  let fence: string | null = inFence ? '```' : null
  let fenceFrom = 0
  let at = 0
  for (const line of text.split('\n')) {
    const f = FENCE.exec(line)
    if (fence) {
      // A part that starts inside a block closes it at the first fence line of any kind.
      const closes = f && (inFence && !ranges.length ? true : f[1][0] === fence[0])
      if (f && closes && f[1].length >= fence.length) {
        ranges.push([fenceFrom, at + line.length])
        fence = null
      }
    } else if (f) {
      fence = f[1]
      fenceFrom = at
    }
    at += line.length + 1
  }
  if (fence) ranges.push([fenceFrom, text.length])
  for (const re of SKIP)
    for (const m of text.matchAll(re)) ranges.push([m.index, m.index + m[0].length])
  return ranges.sort((a, b) => a[0] - b[0])
}

/** Spelled that way on purpose: acronyms (HTML), camelCase and brand names (useState, iPhone). */
const deliberate = (w: string) => (w.length > 1 && w === w.toUpperCase()) || /\p{Ll}\p{Lu}/u.test(w)

/**
 * Whether the character at `i`, next to a word, makes it part of a name in code: a digit (v2),
 * or an underscore with more of the name past it (user_name). An underscore with nothing past
 * it is emphasis: _this_ or __this__.
 */
const joined = (text: string, i: number, step: 1 | -1) =>
  /\d/.test(text[i] ?? '') || (text[i] === '_' && /[\p{L}\d]/u.test(text[i + step] ?? ''))

/**
 * Prefixes written with a hyphen, which the dictionaries don't list alone: pre-war, de-icing,
 * un-American. The word after the hyphen is still checked.
 */
const PREFIXES = new Set(
  `bi co cyber de eco geo hiper inter intra mini mis multi neo post pre proto pseudo quasi semi
  socio sub super tri un uni vice`.split(/\s+/),
)

/**
 * The words to check in `text`, which starts at `offset` in the note. `inFence`: the text starts
 * inside a code block (when checking only part of a big note).
 */
export function wordsToCheck(text: string, offset: number, inFence = false): Word[] {
  const skip = skipped(text, inFence)
  // Words come in order, so one pass over the sorted skipped ranges is enough.
  let next = 0
  let reach = -1 // furthest end among ranges already started
  const inSkip = (from: number, to: number) => {
    while (next < skip.length && skip[next][0] < to) reach = Math.max(reach, skip[next++][1])
    return reach > from
  }
  const out: Word[] = []
  for (const m of text.matchAll(WORD)) {
    const word = m[0].replace(/['’]+$/, '')
    const from = m.index
    const to = from + word.length
    if (word.length < 2 || deliberate(word) || inSkip(from, to)) continue
    if (joined(text, from - 1, -1) || joined(text, to, 1)) continue
    if (text[to] === '-' && PREFIXES.has(word.toLowerCase())) continue
    out.push({ word, from: offset + from, to: offset + to })
  }
  return out
}

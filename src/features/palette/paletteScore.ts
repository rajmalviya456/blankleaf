import { defaultFilter } from 'cmdk'

/** What comes between words: spaces and the punctuation in titles and ids. */
const BETWEEN = /[\s.:/()_,…-]/
const words = (text: string) => text.split(/[\s.:/()_,…-]+/).filter(Boolean)

/**
 * Lower case, with typographic marks as they're typed: curly quotes as straight ones, and an
 * arrow as "to" ("JSON → YAML" reads as "json to yaml").
 */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/\s*→\s*/g, ' to ')

/** Where `q` starts a word in `v`, and whether it is that whole word (those come first). */
function wordMatch(v: string, q: string): { at: number; whole: boolean } | null {
  let part: { at: number; whole: boolean } | null = null
  for (let at = v.indexOf(q); at >= 0; at = v.indexOf(q, at + 1)) {
    if (at > 0 && !BETWEEN.test(v[at - 1])) continue
    const end = at + q.length
    if (end === v.length || BETWEEN.test(v[end])) return { at, whole: true }
    part ??= { at, whole: false }
  }
  return part
}

/**
 * How well a palette item matches what's typed (0 = hidden). cmdk's own fuzzy score lets letters
 * scattered through a title ("spell" in "New from template: Checklist") beat a real word match,
 * so whole-word matches come first and loose matches are kept, but last.
 */
export function paletteScore(value: string, search: string, keywords: string[] = []): number {
  const q = plain(search).trim()
  if (!q) return 1
  const v = plain(value)
  // The title itself (an item's value is its title, then the command's id or the extension).
  if (v === q || (v.startsWith(`${q} `) && !v.slice(q.length + 1).includes(' '))) return 1
  // A whole word before part of one ("Java" before "JavaScript"), and the title's start first.
  const word = wordMatch(v, q)
  if (word) return (word.whole ? 0.95 : 0.9) + (word.at === 0 ? 0.04 : 0)
  if (v.includes(q)) return 0.75
  const keys = keywords.map(plain)
  const kw = keys.flatMap(words)
  if (kw.some((k) => k.startsWith(q))) return 0.65
  const qw = words(q)
  const vw = words(v)
  const inTitle = (w: string) => vw.some((x) => x.startsWith(w))
  if (qw.length > 1 && qw.every((w) => inTitle(w) || kw.some((k) => k.startsWith(w)))) {
    // Every word in the title beats some only in keywords; in the order typed, more so.
    if (!qw.every(inTitle)) return 0.6
    const at = qw.map((w) => vw.findIndex((x) => x.startsWith(w)))
    return at.every((i, n) => n === 0 || i > at[n - 1]) ? 0.64 : 0.62
  }
  if (kw.some((k) => k.includes(q))) return 0.5
  return defaultFilter(v, q, keys) * 0.3
}

/** Symbols and emoji people type often but can't find on a keyboard, with names to search by. */
export interface Sym {
  char: string
  name: string
  /** Extra words to find it by. */
  tags?: string[]
  /** The same emoji in skin tones 1 (light) to 5 (dark), if it has them. */
  skins?: string[]
}

const group = (
  id: string,
  label: string,
  list: string,
): { id: string; label: string; items: Sym[] } => ({
  id,
  label,
  items: list
    .trim()
    .split('\n')
    .map((line) => {
      // "✓ check mark | tick": the character, its name, then other words to find it by.
      const [char, ...rest] = line.trim().split(' ')
      const [name, keywords] = rest.join(' ').split(' | ')
      return keywords ? { char, name, tags: keywords.split(' ') } : { char, name }
    }),
})

export const SYMBOL_GROUPS = [
  group(
    'arrows',
    'Arrows',
    `
→ right arrow
← left arrow
↑ up arrow
↓ down arrow
↔ left right arrow
⇒ double right arrow
⇐ double left arrow
⇔ double left right arrow
↗ up right arrow
↘ down right arrow
↩ return arrow
⟶ long right arrow`,
  ),
  group(
    'maths',
    'Maths',
    `
± plus minus
× times | multiply
÷ divide
≈ almost equal | approximately
≠ not equal
≤ less than or equal
≥ greater than or equal
∞ infinity
√ square root
∑ sum | sigma
π pi
° degree
% percent
‰ per mille
½ half
⅓ one third
¼ quarter
¾ three quarters
² squared | superscript two
³ cubed | superscript three
µ micro`,
  ),
  group(
    'money',
    'Money',
    `
€ euro
£ pound
¥ yen | yuan
₹ rupee
¢ cent
₩ won
₽ ruble
₿ bitcoin`,
  ),
  group(
    'typography',
    'Typography',
    `
— em dash
– en dash
… ellipsis
• bullet
· middle dot
“ left double quote
” right double quote
‘ left single quote
’ right single quote | apostrophe
« left angle quote | guillemet
» right angle quote | guillemet
§ section
¶ paragraph | pilcrow
† dagger
© copyright
® registered
™ trademark
№ numero | number`,
  ),
  group(
    'marks',
    'Marks',
    `
✓ check mark | tick
✔ heavy check mark
✗ cross mark
✘ heavy cross
★ black star
☆ white star
♥ heart
⚠ warning
⚡ lightning
☐ empty box
☑ checked box
● circle
○ white circle
■ square
◆ diamond
♪ music note
☀ sun
☁ cloud
☂ umbrella
☎ telephone
✉ envelope
⌘ command key
⌥ option key
⇧ shift key
⏎ return key`,
  ),
]

/**
 * The words in a name, or in what's typed: lower case, accents left off (Curaçao is found as
 * curacao), one kind of apostrophe (o’clock as o'clock), split at colons and commas as names
 * show ("flag: India") and at `_` as in a :red_heart: shortcode.
 */
function wordsIn(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .split(/[\s:,_]+/)
    .filter(Boolean)
}

/** Each symbol's words, worked out once: its name's, and its name's with its keywords. */
const known = new WeakMap<Sym, { name: string; nameWords: string[]; all: string[] }>()
function wordsOf(s: Sym) {
  let words = known.get(s)
  if (!words) {
    const nameWords = wordsIn(s.name)
    const all = [...nameWords, ...(s.tags ?? []).flatMap(wordsIn)]
    words = { name: nameWords.join(' '), nameWords, all }
    known.set(s, words)
  }
  return words
}

/** A word typed fits a word that starts with it, or, typed in the plural, its singular. */
function fits(typed: string, word: string): boolean {
  if (word.startsWith(typed)) return true
  if (!typed.endsWith('s')) return false
  return word === typed.slice(0, -1) || (typed.endsWith('es') && word === typed.slice(0, -2))
}

/** Without the marks that ask for emoji or text style: a typed ❤ is the ❤️ emoji. */
const bare = (char: string) => char.replace(/[\uFE0E\uFE0F]/g, '')

/**
 * Symbols (and any extra, such as emoji) whose name or keywords hold every word typed, or that
 * are the character typed, best first: that character, the name exactly, names that start
 * with what's typed, names with every word in them, then the rest (found by a keyword).
 */
export function findSymbols(query: string, extra: Sym[] = []): Sym[] {
  const typed = bare(query.trim())
  if (!typed) return []
  const words = wordsIn(typed)
  const phrase = words.join(' ')
  const all = [...SYMBOL_GROUPS.flatMap((g) => g.items), ...extra]
  const rankOf = (s: Sym) => {
    if (bare(s.char) === typed || s.skins?.some((t) => bare(t) === typed)) return 0
    const own = wordsOf(s)
    if (!words.length || !words.every((w) => own.all.some((n) => fits(w, n)))) return -1
    if (own.name === phrase) return 1
    if (own.name.startsWith(phrase)) return 2
    return words.every((w) => own.nameWords.some((n) => fits(w, n))) ? 3 : 4
  }
  // Within a rank, the list's order.
  return all
    .map((s, i) => ({ s, i, rank: rankOf(s) }))
    .filter((h) => h.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((h) => h.s)
}

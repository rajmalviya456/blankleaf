/**
 * The words the person added to the spelling dictionary ("Add to dictionary"). They're kept in
 * this browser, go into backups, and come back with them.
 */
const KEY = 'blankleaf:dictionary'

export function personalWords(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((w) => typeof w === 'string') : []
  } catch {
    return []
  }
}

/** Adds words to the ones kept; returns those that weren't there yet. */
export function rememberWords(words: string[]): string[] {
  const known = new Set(personalWords())
  const added: string[] = []
  for (const w of words)
    if (!known.has(w)) {
      known.add(w)
      added.push(w)
    }
  try {
    if (added.length) localStorage.setItem(KEY, JSON.stringify([...known]))
  } catch {
    // Storage blocked: the words are known for this visit only.
  }
  return added
}

/** One word as the dictionary keeps it, as a damaged or hand-edited file might not hold. */
export const isDictionaryWord = (w: unknown): w is string =>
  typeof w === 'string' && w.length > 0 && w.length <= 64 && !/\s/.test(w)

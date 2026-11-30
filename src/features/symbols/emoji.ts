import type { Sym } from './symbols'

/** Emoji categories in Unicode order, numbered as in emojibase's groups (2 is skin-tone parts). */
export const EMOJI_CATEGORIES = [
  { id: 'smileys', label: 'Smileys', icon: '😀', group: 0 },
  { id: 'people', label: 'People', icon: '👋', group: 1 },
  { id: 'animals', label: 'Animals & nature', icon: '🐻', group: 3 },
  { id: 'food', label: 'Food & drink', icon: '🍔', group: 4 },
  { id: 'travel', label: 'Travel & places', icon: '✈️', group: 5 },
  { id: 'activities', label: 'Activities', icon: '⚽', group: 6 },
  { id: 'objects', label: 'Objects', icon: '💡', group: 7 },
  { id: 'symbols', label: 'Symbols', icon: '❤️', group: 8 },
  { id: 'flags', label: 'Flags', icon: '🏁', group: 9 },
] as const

export type EmojiCategoryId = (typeof EMOJI_CATEGORIES)[number]['id']

export interface EmojiGroup {
  id: EmojiCategoryId
  label: string
  items: Sym[]
}

/** The emoji in skin tone 1 to 5, or as it is for 0 or when it has no tones. */
export function withTone(sym: Sym, tone: number): Sym {
  const char = tone > 0 ? sym.skins?.[tone - 1] : undefined
  return char ? { ...sym, char } : sym
}

/** Tone choices, with a raised hand to show each. */
export const SKIN_TONES = [
  { tone: 0, label: 'Default', sample: '✋' },
  { tone: 1, label: 'Light', sample: '✋🏻' },
  { tone: 2, label: 'Medium-light', sample: '✋🏼' },
  { tone: 3, label: 'Medium', sample: '✋🏽' },
  { tone: 4, label: 'Medium-dark', sample: '✋🏾' },
  { tone: 5, label: 'Dark', sample: '✋🏿' },
] as const

let cache: Promise<EmojiGroup[]> | null = null

/** Every emoji this device can show, by category. The data loads only when first asked for. */
export function loadEmoji(): Promise<EmojiGroup[]> {
  // The data and the code that sorts it download together, the first time they're wanted.
  cache ??= Promise.all([import('emojibase-data/en/data.json'), import('./emojiGroups')])
    .then(([data, { buildEmojiGroups, canDrawEmoji }]) =>
      buildEmojiGroups(data.default, canDrawEmoji),
    )
    .catch((err: unknown) => {
      cache = null // let the next open try again
      throw err
    })
  return cache
}

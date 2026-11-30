/** Emoji data sorted into the picker's categories: loaded with the data, not at start-up. */
import meta from 'emojibase-data/meta/groups.json'
import { EMOJI_CATEGORIES, type EmojiCategoryId, type EmojiGroup } from './emoji'

/**
 * Unicode's own groups put some emoji where people don't look for them. These move to the
 * tab the iPhone keyboard uses, so hearts are with symbols and the sun with nature.
 */
const MOVED: Record<string, EmojiCategoryId> = {
  heart: 'symbols',
  emotion: 'symbols', // 💯 💢 💬 💤
  'sky-weather': 'animals', // ☀️ 🌙 🌈 🔥 🌊
  time: 'objects', // ⏰ ⌛ 🕐
  clothing: 'people', // 👕 👗 👟 👑
}

const subgroupNames = meta.subgroups as Record<string, string>

function categoryOf(e: RawEmoji): EmojiCategoryId | undefined {
  const moved = e.subgroup === undefined ? undefined : MOVED[subgroupNames[e.subgroup]]
  return moved ?? EMOJI_CATEGORIES.find((c) => c.group === e.group)?.id
}
/** The fields used from emojibase's data. */
interface RawEmoji {
  emoji: string
  label: string
  tags?: string[]
  group?: number
  subgroup?: number
  order?: number
  version: number
  skins?: { emoji: string; tone?: number | number[]; version: number }[]
}

/** Versions every current phone and computer draws; only newer ones get tested. */
const SAFE_VERSION = 5

/**
 * The newest emoji version this device can draw, found by testing one plain (not joined)
 * emoji from each newer version, newest first.
 */
function newestDrawable(data: RawEmoji[], canDraw: (char: string) => boolean): number {
  const versions = [...new Set(data.map((e) => e.version))]
    .filter((v) => v > SAFE_VERSION)
    .sort((a, b) => b - a)
  for (const v of versions) {
    const sample = data.find((e) => e.version === v && !e.emoji.includes('\u200d'))
    if (sample && canDraw(sample.emoji)) return v
  }
  return SAFE_VERSION
}

/** Emoji grouped by category, leaving out any too new for this device to draw. */
export function buildEmojiGroups(
  data: RawEmoji[],
  canDraw: (char: string) => boolean,
): EmojiGroup[] {
  // Point releases (13.1, 15.1…) only add joined sequences of older emoji, which a device
  // without them shows as the parts side by side, never as an empty box.
  const newest = newestDrawable(data, canDraw)
  const limit = Math.floor(newest) + 1
  return EMOJI_CATEGORIES.map((c) => ({
    id: c.id,
    label: c.label,
    items: data
      .filter((e) => categoryOf(e) === c.id && e.version < limit)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((e) => ({ char: e.emoji, name: e.label, tags: e.tags, skins: tonesOf(e, newest) })),
  }))
}

/**
 * The five single-tone versions, lightest first. Mixed tones (🧑🏻‍🤝‍🧑🏿) are left out, and so are
 * tones added after the emoji itself (👯 in Emoji 17) that the device can't draw: it would show
 * the emoji and then a loose swatch. Tones that came with the emoji show as it does.
 */
function tonesOf(e: RawEmoji, newest: number): string[] | undefined {
  const skins = [1, 2, 3, 4, 5].map(
    (t) => e.skins?.find((s) => s.tone === t && s.version <= Math.max(e.version, newest))?.emoji,
  )
  return skins.every(Boolean) ? (skins as string[]) : undefined
}

/**
 * Whether the device's fonts draw this as a colour emoji rather than an empty box: the box
 * comes out in the plain fill colour, a real emoji in colour.
 */
export function canDrawEmoji(char: string): boolean {
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  } catch {
    // No canvas (tests, very old browsers): show everything.
  }
  if (!ctx) return true
  const size = 20
  ctx.canvas.width = ctx.canvas.height = size
  ctx.textBaseline = 'top'
  ctx.font = `${size - 4}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`
  ctx.fillStyle = '#000'
  ctx.fillText(char, 0, 0)
  const px = ctx.getImageData(0, 0, size, size).data
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] && (px[i] !== px[i + 1] || px[i + 1] !== px[i + 2])) return true
  }
  return false
}

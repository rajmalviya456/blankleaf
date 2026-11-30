/**
 * The Rounded editor font looks rounded only where the browser has a rounded font to show it in:
 * Safari's ui-rounded, or SF Pro Rounded or Nunito installed. Elsewhere (Chrome, Edge, Firefox)
 * it comes out in the system font, the same as Sans, so the choice is left out there.
 */
import { EDITOR_FONTS } from '../domain/defaults'
import type { EditorFont } from '../domain/types'

/** The rounded fonts in --font-rounded (src/styles/index.css), before its plain fallbacks. */
export const ROUNDED_FONTS = ['ui-rounded', "'SF Pro Rounded'", 'Nunito'] as const

const SAMPLE = 'mmmmmmmmmmlli 0123456789 Rounded'
let found: boolean | undefined

/**
 * Whether one of them is there: text set in it, with a fallback that surely is, comes out a
 * different width from the fallback alone. Measured on a canvas, once.
 */
export function hasRoundedFont(): boolean {
  if (found !== undefined) return found
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = document.createElement('canvas').getContext('2d')
  } catch {
    // No canvas: nothing to measure with.
  }
  if (!ctx) return (found = false)
  const canvas = ctx
  const width = (family: string) => {
    canvas.font = `40px ${family}`
    return canvas.measureText(SAMPLE).width
  }
  // Two fallbacks, in case a rounded font happens to be exactly as wide as one of them.
  found = ['monospace', 'serif'].some((fallback) => {
    const plain = width(fallback)
    return ROUNDED_FONTS.some((font) => width(`${font}, ${fallback}`) !== plain)
  })
  return found
}

/** Measure again next time (tests). */
export function __forgetRoundedFont(): void {
  found = undefined
}

/**
 * The editor fonts to offer: Rounded only where it looks rounded, or while it's the one chosen,
 * so the choice still shows and can be changed. A note set to it keeps it either way.
 */
export function offeredEditorFonts(chosen?: EditorFont): typeof EDITOR_FONTS {
  return EDITOR_FONTS.filter(
    (f) => f.value !== 'rounded' || chosen === 'rounded' || hasRoundedFont(),
  )
}

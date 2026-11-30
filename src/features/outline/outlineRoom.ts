/**
 * Whether the outline panel has room beside the note, and where it hasn't (a small tablet
 * upright), the toolbar's Outline menu to show the headings in instead.
 */

/** Where the panel has room: Tailwind's md, the width its max-md:hidden hides it below. */
export const OUTLINE_ROOM_QUERY = '(min-width: 48rem)'

/** The panel can show beside the note at the window's width now. */
export const outlineFits = (): boolean =>
  typeof window.matchMedia !== 'function' || window.matchMedia(OUTLINE_ROOM_QUERY).matches

/** How to open each Outline menu on screen (the toolbar's one). */
export const outlineMenus = new Set<() => void>()

/**
 * Where the panel has no room, shows the note's headings in the toolbar's Outline menu
 * instead. False where the panel has room, or with no menu on screen to open.
 */
export function showOutlineInMenu(): boolean {
  const open = outlineFits() ? undefined : [...outlineMenus].at(-1)
  open?.()
  return !!open
}

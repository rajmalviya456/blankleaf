/**
 * Colors for people in a live pad (cursors, selections, the people list). Each keeps at least
 * 3:1 contrast against the editor background in both themes (spec §6.3, WCAG 1.4.11).
 */
export const PAD_COLORS: readonly string[] = [
  '#dc2626', // red
  '#c2410c', // orange
  '#a16207', // amber
  '#15803d', // green
  '#0f766e', // teal
  '#0e7490', // cyan
  '#2563eb', // blue
  '#7c3aed', // violet
  '#9333ea', // purple
  '#db2777', // pink
]

/** The color of a Yjs awareness client: the same one each time for the same client. */
export function colorFor(clientId: number): string {
  const i = Math.abs(Math.trunc(clientId)) % PAD_COLORS.length
  return PAD_COLORS[i]
}

/**
 * Focus is on nothing, or on the page itself (what had it has gone, say): something may take it
 * without pulling it from where someone put it. Checks `now`, by default what has focus now.
 */
export const focusIsFree = (now: Element | null = document.activeElement): boolean =>
  !now || now === document.body

/**
 * Whether this page load may join a pad, without loading padEntry.ts (and the link parsing with
 * it): only then does it load. Part of the start-up code, so it stays this small (spec §7.6).
 */

export const PAD_HASH_PREFIX = '#/p/'

/** Where this tab keeps the pad link it's joining, across a reload (see padEntry.ts). */
export const PAD_ENTRY = 'blankleaf:pad-entry'

/** A pad link in the address bar, or one this tab was joining before a reload. */
export function mayJoinPad(): boolean {
  if (location.hash.startsWith(PAD_HASH_PREFIX)) return true
  try {
    return !!window.sessionStorage.getItem(PAD_ENTRY)
  } catch {
    // Storage blocked: nothing was kept.
    return false
  }
}

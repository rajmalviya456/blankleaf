/**
 * Which pad link, if any, this page load joins (spec §6.2). Loaded before the app only when
 * padEntryGate.ts says there may be one; the join view itself (JoinPadView.tsx), Yjs and PeerJS
 * load only when there is one to join.
 *
 * The link's key leaves the address bar as soon as it's read. Until the guest joins or cancels it
 * waits in this tab's session storage instead, so a reload comes back to the join view, as a
 * share link comes back to the share page (see shareEntry.ts).
 */
import { SHARE_HASH_PREFIX } from '../share/link'
import { forgetShare } from '../share/shareEntry'
import { parsePadHash, type PadLinkParts } from './link'
import { PAD_ENTRY, PAD_HASH_PREFIX } from './padEntryGate'

/** Opening the app for something else (text shared into it, a home-screen shortcut). */
const LAUNCH_PARAMS = ['title', 'text', 'url', 'shortcut']

/** This tab's session storage. Browsers that block storage throw on merely reading it. */
function tabStorage(): Storage | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/**
 * The pad to join: a link in the address bar, or the one this tab was joining before a reload.
 * 'invalid' for a link cut short or mangled, so the guest hears why nothing opens.
 */
export function takePadEntry(): PadLinkParts | 'invalid' | null {
  const { hash } = location
  if (!hash.startsWith(PAD_HASH_PREFIX)) {
    // A share link, or the app opened for something else: that wins, and the pad is let go of.
    const params = new URLSearchParams(location.search)
    if (hash.startsWith(SHARE_HASH_PREFIX) || LAUNCH_PARAMS.some((p) => params.has(p))) {
      forgetPadEntry()
      return null
    }
    let waiting: string | null = null
    try {
      waiting = tabStorage()?.getItem(PAD_ENTRY) ?? null
    } catch {
      // Storage blocked: nothing was kept.
    }
    return waiting ? parsePadHash(waiting) : null
  }
  // Keep the key out of the address bar and history once read.
  history.replaceState(null, '', location.pathname + location.search)
  // A newer link than any share page this tab was showing.
  forgetShare()
  const parts = parsePadHash(hash)
  if (!parts) {
    forgetPadEntry()
    return 'invalid'
  }
  try {
    tabStorage()?.setItem(PAD_ENTRY, hash)
  } catch {
    // Storage full or blocked: the link still opens, a reload just won't come back to it.
  }
  return parts
}

/** Joined or cancelled: a reload opens the notepad as it is. */
export function forgetPadEntry(): void {
  try {
    tabStorage()?.removeItem(PAD_ENTRY)
  } catch {
    // Storage blocked: nothing was kept.
  }
}

import type { SidePanel } from '../../domain/types'
import { getActiveView } from '../../features/editor/activeView'
import { getStore } from '../../store/store'

/**
 * Peeking at the hidden side panel: the mouse resting on a rail button shows that panel over
 * the note for as long as the mouse is on the rail or the panel. Mouse only, so nothing opens
 * by accident under a finger or a pen. Clicking the button pins it (see Rail).
 */

/** Long enough that passing over the rail on the way somewhere else opens nothing. */
export const PEEK_OPEN_MS = 300
/** Time to cross from the rail into the panel. */
export const PEEK_CLOSE_MS = 200

let openTimer: ReturnType<typeof setTimeout> | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined

const s = () => getStore().getState()
const peeking = () => s().ui.sidebarPeek
const set = (sidebarPeek: SidePanel | null) => {
  if (peeking() !== sidebarPeek) s().setUi({ sidebarPeek })
}
const cancel = () => {
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
}
const peekPanel = () => document.querySelector('aside[data-peek]')

/** The mouse came onto a rail button. */
export function peekEnter(panel: SidePanel, pointerType: string): void {
  if (pointerType !== 'mouse' || s().session.sidebar.open) return
  cancel()
  // Already showing one: the next is shown at once, as the mouse moves down the rail.
  if (peeking()) set(panel)
  else openTimer = setTimeout(() => set(panel), PEEK_OPEN_MS)
}

/** The mouse came onto the peeking panel. */
export function peekStay(): void {
  clearTimeout(closeTimer)
}

/** The mouse left the rail button or the panel. */
export function peekLeave(): void {
  clearTimeout(openTimer)
  if (!peeking()) return
  clearTimeout(closeTimer)
  closeTimer = setTimeout(() => {
    // Typing in it (a search, a rename): it stays until the focus goes elsewhere.
    if (peekPanel()?.contains(document.activeElement)) return
    set(null)
  }, PEEK_CLOSE_MS)
}

/** The focus left the peeking panel for somewhere outside it. */
export function peekBlur(to: EventTarget | null): void {
  if (to instanceof Node && peekPanel()?.contains(to)) return
  if (peekPanel()?.matches(':hover')) return
  peekLeave()
}

/** Escape: hide it now, and give the cursor back to the note. */
export function peekClose(): void {
  cancel()
  const hadFocus = peekPanel()?.contains(document.activeElement)
  set(null)
  if (hadFocus) getActiveView()?.focus()
}

/** Class names and helpers the toolbar and its More tools menu share. */
import { useRef, useState, type PointerEvent } from 'react'
import { getStore } from '../../store/store'
import { toast } from '../../ui/toast'
import { useBackStackEntry } from '../phone/useBackStackEntry'

// A toggle that's on (Wrap long lines, Voice typing) has an accent edge too (3:1), not only the
// faint tint and colour.
export const btn =
  'grid h-7 min-w-7 shrink-0 place-items-center rounded-md px-1 text-fg-muted outline-none hover:bg-bg-hover hover:text-fg focus-visible:bg-bg-hover focus-visible:text-fg disabled:pointer-events-none disabled:opacity-35 aria-pressed:bg-accent-soft aria-pressed:text-accent aria-pressed:ring-1 aria-pressed:ring-accent'
export const menuBtn = btn
  .replace('grid ', 'flex ')
  .replace('place-items-center', 'items-center gap-0.5 px-1.5')

/** A menu row; its text colour is added where it's used (normal or danger). 44px on phones. */
export const itemBase =
  'flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-ui-12.5 outline-none data-[highlighted]:bg-accent-soft data-[disabled]:opacity-40 max-sm:min-h-11'
export const item = `${itemBase} text-fg`
/**
 * A long menu can outgrow the space beside its button (a phone's taller rows, or one held
 * sideways): it fits that space and scrolls.
 */
export const menuContent =
  'z-50 min-w-44 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg'

export async function copyAllText(noteId: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(getStore().getState().notes[noteId]?.content ?? '')
    toast('Copied note text')
  } catch {
    toast('Couldn’t copy — your browser blocked clipboard access.', { tone: 'warn' })
  }
}

/**
 * Where focus goes when a toolbar menu closes: if the chosen action already put it somewhere
 * (the note, at a heading), it stays there; otherwise back to the menu's button, never lost.
 */
export function keepMovedFocus(e: Event): void {
  const now = document.activeElement
  if (now && now !== document.body) e.preventDefault()
}

/**
 * Open state for a toolbar menu, and props for its button. A mouse opens the menu as the button
 * goes down; a finger or pen opens it on the tap, as it lifts, so a swipe along the phone's tool
 * row just scrolls the row, and the cursor (and the keyboard) stay in the note. Keys work as
 * before. Not on the click after a tap: iOS sends none once the touch-down is held back.
 * On a phone, Back closes the open menu, not the app. `kept`: open state the caller keeps
 * instead (a note row's ⋯ menu, which a long-press on the row opens too).
 */
export function useTapToOpen(kept?: { open: boolean; onOpenChange(open: boolean): void }) {
  const [own, setOwn] = useState(false)
  const open = kept ? kept.open : own
  const setOpen = kept ? kept.onOpenChange : setOwn
  useBackStackEntry(open, () => setOpen(false))
  // Where a finger or pen came down on the button, until it lifts or the row scrolls.
  const press = useRef<{ x: number; y: number } | null>(null)
  const trigger = {
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      const touch = e.pointerType !== 'mouse' && !e.currentTarget.disabled
      press.current = touch ? { x: e.clientX, y: e.clientY } : null
      // Not yet: the touch may be the start of a swipe.
      if (touch) e.preventDefault()
    },
    onPointerUp(e: PointerEvent<HTMLButtonElement>) {
      const at = press.current
      press.current = null
      // A tap: lifted about where it came down.
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) < 10) setOpen(!open)
    },
    // The browser took the touch to scroll the row: there's no tap.
    onPointerCancel() {
      press.current = null
    },
  }
  return { open, onOpenChange: setOpen, trigger }
}

/**
 * Focus for a note's context menu (on its tab or its row in the list). Dialogs and the rename box
 * can open from it, and Radix would leave focus on <body> as it closes: this puts focus back
 * where the menu was opened from, else on `fallback` inside the trigger, else on the note.
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import { refocus } from '../../ui/refocus'
import { getActiveView } from '../editor/activeView'
import { keepMovedFocus } from '../toolbar/toolbarStyles'
import { openOnMenuKey } from './noteMenu'

export function useContextMenuFocus(fallback: string) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLElement>(null)
  /** What had focus as a press began: a right-click focuses the trigger on its way to the menu. */
  const pressed = useRef<Element | null>(null)
  /** Where the menu was opened from, for focus to go back to. */
  const opener = useRef<Element | null>(null)
  /** Whether the menu is open now, for a key's handler that runs before React redraws. */
  const isOpen = useRef(false)
  /**
   * Runs once the menu has closed. The rename box takes focus as it appears, which the open
   * menu would take straight back (it keeps focus inside itself), so it opens after.
   */
  const afterClose = useRef<(() => void) | null>(null)

  /** Back where the menu was opened from, else `fallback` in the trigger, else the note now showing. */
  const returnFocus = () => {
    if (refocus(opener.current) || refocus(trigger.current?.querySelector(fallback) ?? null)) return
    getActiveView()?.focus()
  }

  return {
    open,
    trigger,
    returnFocus,
    /** Where the menu was opened from. */
    openedFrom: () => opener.current,
    /** Run `fn` once the menu has closed, instead of putting focus back. */
    afterClose(fn: () => void) {
      afterClose.current = fn
    },
    /** Shut it from outside, as a drag picks the tab up. */
    close() {
      isOpen.current = false
      setOpen(false)
    },
    onOpenChange(next: boolean) {
      // Opened again while open (the browser and the trigger both opening it from a key): where
      // it was opened from stays as it was.
      if (next && !isOpen.current) opener.current = pressed.current ?? document.activeElement
      pressed.current = null
      isOpen.current = next
      setOpen(next)
    },
    onPointerDown() {
      pressed.current = document.activeElement
    },
    // Opened from the keyboard (the menu key or Shift+F10): back to the trigger.
    onKeyDown(e: KeyboardEvent) {
      pressed.current = null
      openOnMenuKey(e, () => isOpen.current)
    },
    onCloseAutoFocus(e: Event) {
      const run = afterClose.current
      afterClose.current = null
      if (run) {
        e.preventDefault()
        run()
        return
      }
      // Focus an action moved (into a dialog, say) stays there.
      keepMovedFocus(e)
      if (e.defaultPrevented) return
      e.preventDefault()
      returnFocus()
    },
  }
}

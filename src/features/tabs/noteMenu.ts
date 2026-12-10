import type { KeyboardEvent } from 'react'

/** The note menu's box. It fits the space it has and scrolls: not all its rows fit a short screen. */
export const noteMenuClass =
  'z-50 max-h-[var(--radix-context-menu-content-available-height)] min-w-48 overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg'

/**
 * Opens a context menu on the menu key or Shift+F10. Chrome opens it from these keys itself;
 * Safari doesn't, so this does when the browser hasn't, below the element as the browser would.
 * Whether the browser did is told by its contextmenu event, not by whether the menu is open by
 * then: a busy browser can run the Escape that closes it first, and opening it again would bring
 * back a menu the person just shut.
 */
export function openOnMenuKey(e: KeyboardEvent, isOpen: () => boolean): void {
  if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
  const el = e.target as HTMLElement
  const doc = el.ownerDocument
  let browserOpened = false
  const saw = () => (browserOpened = true)
  doc.addEventListener('contextmenu', saw, true)
  setTimeout(() => {
    doc.removeEventListener('contextmenu', saw, true)
    if (browserOpened || isOpen() || !el.isConnected) return
    const r = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: r.left + r.width / 2,
        clientY: r.bottom,
      }),
    )
  })
}

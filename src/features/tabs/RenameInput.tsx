import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { composing } from '../../lib/ime'
import { focusIsFree } from '../../ui/focusIsFree'

interface Props {
  initial: string
  onCommit(value: string): void
  onCancel(): void
  /** After Enter or Escape (not a click away), so focus can go back where it came from. */
  onKeyboardDone?(): void
  /**
   * Float the input over this element instead of rendering it in place. A tab list may
   * contain only tabs, so the desktop tab bar shows its rename box on top of the tab.
   */
  anchor?: HTMLElement | null
}

/**
 * Input used to rename a tab. Enter, a click away or the box going away commits; Escape cancels.
 */
export function RenameInput({ initial, onCommit, onCancel, onKeyboardDone, anchor }: Props) {
  const [value, setValue] = useState(initial)
  // Where the tab is on screen, for the box to sit over it.
  const [rect, setRect] = useState(() => anchor?.getBoundingClientRect() ?? null)
  const done = useRef(false)
  /** The box lost the focus with the window: another app or browser tab came to the front. */
  const away = useRef(false)
  const ref = useRef<HTMLInputElement>(null)

  // The strip may have been scrolled away from the tab: it's brought into view first, then the
  // box is placed over it, and stays over it as the strip scrolls.
  useLayoutEffect(() => {
    if (!anchor) return
    anchor.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    const place = () => setRect(anchor.getBoundingClientRect())
    place()
    const follow = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(anchor)) place()
    }
    document.addEventListener('scroll', follow, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor])

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const finish = (commit: boolean) => {
    if (done.current) return
    done.current = true
    // Unchanged is not a rename: an automatic title keeps following the first line.
    if (commit && value.trim() !== initial.trim()) onCommit(value)
    else onCancel()
  }

  // Taken off the page while it has focus (Back or a drag closing the sheet, the tab closing,
  // zen mode), the box gets no blur: what was typed is kept then too.
  const finishOnRemove = useEffectEvent(() => finish(true))
  useEffect(() => {
    const el = ref.current
    return () => {
      // Still on the page: only StrictMode re-running effects, not the box going away.
      if (el && !el.isConnected) finishOnRemove()
    }
  }, [])

  // Back from the other app, the focus is the box's again, to finish what was typed. Unless
  // something else in the app has it by now (the click that brought the window back, say):
  // that's a click away, which keeps the name.
  const comeBack = useEffectEvent(() => {
    if (!away.current) return
    away.current = false
    const at = document.activeElement
    if (focusIsFree(at)) ref.current?.focus()
    else if (at !== ref.current) finish(true)
  })
  useEffect(() => {
    const back = () => comeBack()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [])

  const input = (
    <input
      ref={ref}
      aria-label="Rename note"
      dir="auto"
      // Escape cancels the rename and only that: a sheet the box is in stays open.
      data-own-escape
      value={value}
      size={Math.max(8, Math.min(value.length + 1, 40))}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        // Switching to another app (Cmd+Tab, Alt+Tab) isn't a click away: the box waits.
        if (document.hasFocus()) finish(true)
        else away.current = true
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (composing(e)) return
        if (e.key === 'Enter' || e.key === 'Escape') {
          finish(e.key === 'Enter')
          onKeyboardDone?.()
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      // A text field like any other: its own menu (paste, spelling) and middle-click. Floated
      // over a tab, its events still reach the tab's handlers, which would open the tab's menu
      // or close the tab.
      onContextMenu={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onAuxClick={(e) => e.stopPropagation()}
      style={
        rect
          ? {
              position: 'fixed',
              left: rect.left,
              top: rect.top,
              height: rect.height,
              minWidth: rect.width,
            }
          : undefined
      }
      className={
        'min-w-0 rounded-sm border border-accent bg-bg-sunken px-1 text-fg outline-none' +
        (rect ? ' z-50 text-ui-12.5' : '')
      }
    />
  )
  if (!anchor) return input
  // Inside the tab bar's landmark (not loose in <body>), so it stays in the page's regions.
  return rect ? createPortal(input, anchor.closest('header') ?? document.body) : null
}

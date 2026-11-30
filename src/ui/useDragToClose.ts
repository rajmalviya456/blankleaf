/** Drag a sheet down by its handle to close it; short drags spring back. */
import { useRef, type PointerEvent as ReactPointerEvent } from 'react'

const CLOSE_DISTANCE = 80 // px
const CLOSE_VELOCITY = 0.5 // px/ms
/** The speed that counts is the finger's over this last part of the drag. */
const VELOCITY_WINDOW = 100 // ms

/** The sheet the handle belongs to. */
const sheetOf = (e: ReactPointerEvent) =>
  (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-surface]')

type Move = { t: number; dy: number }

/**
 * How fast (px/ms) the finger was going as it let go, over the drag's last 100ms: a flick
 * after a pause on the handle counts, a drag that stopped before letting go doesn't.
 */
function releaseSpeed(moves: Move[]): number {
  const last = moves[moves.length - 1]
  const recent = moves.filter((m) => last.t - m.t <= VELOCITY_WINDOW)
  // Nothing but the release that recently: measure from the move before it.
  const from = recent.length > 1 ? recent[0] : (moves[moves.length - 2] ?? last)
  return (last.dy - from.dy) / Math.max(1, last.t - from.t)
}

export function useDragToClose(onClose: () => void) {
  // Where the drag started, how far down it is now, and its recent moves.
  const drag = useRef<{ y: number; dy: number; moves: Move[] } | null>(null)

  const follow = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    d.dy = Math.max(0, e.clientY - d.y)
    const t = performance.now()
    d.moves.push({ t, dy: d.dy })
    // Only the last 100ms matter, and the move just before them.
    while (d.moves.length > 2 && t - d.moves[1].t > VELOCITY_WINDOW) d.moves.shift()
    const sheet = sheetOf(e)
    if (!sheet) return
    sheet.style.transition = 'none' // follow the finger 1:1; the CSS transition is for springing back
    sheet.style.transform = `translateY(${d.dy}px)`
  }
  const reset = (e: ReactPointerEvent) => {
    drag.current = null
    const sheet = sheetOf(e)
    if (!sheet) return
    sheet.style.transition = ''
    sheet.style.transform = ''
  }

  return {
    onPointerDown(e: ReactPointerEvent) {
      drag.current = { y: e.clientY, dy: 0, moves: [{ t: performance.now(), dy: 0 }] }
      ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    },
    onPointerMove: follow,
    onPointerUp(e: ReactPointerEvent) {
      const d = drag.current
      if (!d) return
      follow(e)
      const close = d.dy > CLOSE_DISTANCE || (releaseSpeed(d.moves) > CLOSE_VELOCITY && d.dy > 40)
      reset(e)
      if (close) onClose()
    },
    onPointerCancel: reset,
  }
}

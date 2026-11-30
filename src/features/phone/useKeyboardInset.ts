/**
 * Height (px) of the layout viewport currently covered by the on-screen keyboard, from the
 * Visual Viewport API. 0 when the keyboard is closed or the API is missing.
 */
import { useSyncExternalStore } from 'react'

/** What the keyboard covered when last measured at normal zoom. */
let held = 0

function inset(): number {
  const vv = window.visualViewport
  if (!vv) return 0
  // Pinch zoom shrinks the visible part of the page too, but that isn't the keyboard: keep
  // what was measured at normal size until the zoom goes back.
  if (Math.abs(vv.scale - 1) > 0.01) return held
  held = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
  return held
}

export function useKeyboardInset(): number {
  return useSyncExternalStore(
    (cb) => {
      const vv = window.visualViewport
      if (!vv) return () => {}
      vv.addEventListener('resize', cb)
      vv.addEventListener('scroll', cb)
      return () => {
        vv.removeEventListener('resize', cb)
        vv.removeEventListener('scroll', cb)
      }
    },
    inset,
    () => 0,
  )
}

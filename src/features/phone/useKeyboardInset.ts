/**
 * Height (px) of the layout viewport currently covered by the on-screen keyboard, from the
 * Visual Viewport API. 0 when the keyboard is closed or the API is missing.
 */
import { EditorView } from '@codemirror/view'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { getActiveView } from '../editor/activeView'

/** Pinched in (or out): the visible part of the page is no longer the screen's size. */
const zoomed = (vv: VisualViewport) => Math.abs(vv.scale - 1) > 0.01

function inset(): number {
  const vv = window.visualViewport
  if (!vv) return 0
  if (!zoomed(vv)) return Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
  // Pinch zoom shrinks the visible part of the page too, but that isn't the keyboard: at its
  // zoom, what's visible is the screen above the keyboard, wherever it's panned to. The page's
  // own height doesn't change with zoom (where iOS's innerHeight might).
  const page = Math.max(window.innerHeight, document.documentElement.clientHeight)
  return Math.max(0, Math.round(page - vv.height * vv.scale))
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

/**
 * Keeps a layout clear of the on-screen keyboard (phones, and tablets in the laptop layout):
 * the page stays put, the cursor line stays in view as the keyboard opens, and --kb on the root
 * says how much the keyboard covers, for toasts and sheets outside the layout. Returns that
 * height, which the layout pads itself by; 0 while `on` is false.
 */
export function useKeyboardClearance(on: boolean): number {
  const measured = useKeyboardInset()
  const kb = on ? measured : 0
  // Keyboard opening (or growing) while the note has the cursor: keep the caret line in view
  // above whatever sits below the note. Not as it closes, so the note stays where it was
  // scrolled, and not for a field elsewhere, such as a sheet's, that brought the keyboard up.
  const lastKb = useRef(kb)
  useEffect(() => {
    const opening = kb > lastKb.current
    lastKb.current = kb
    const view = getActiveView()
    if (!opening || !view?.hasFocus) return
    view.dispatch({
      effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'nearest' }),
    })
  }, [kb])
  // iOS scrolls the whole page up when the keyboard opens; keep the top of the layout on screen.
  useEffect(() => {
    const vv = window.visualViewport
    if (!on || !vv) return
    // Not while pinched in: there the reader pans around the page, and it'd snap back.
    const pin = () => {
      if (!zoomed(vv) && (window.scrollY > 0 || vv.offsetTop > 0)) window.scrollTo(0, 0)
    }
    vv.addEventListener('scroll', pin)
    vv.addEventListener('resize', pin)
    return () => {
      vv.removeEventListener('scroll', pin)
      vv.removeEventListener('resize', pin)
    }
  }, [on])
  // Toasts live outside the layout, so share the keyboard height on the root too; and whether
  // it's up, so centred dialogs move up out of its way (index.css).
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    root.style.setProperty('--kb', `${kb}px`)
    root.toggleAttribute('data-kb', kb > 0)
    return () => {
      root.style.removeProperty('--kb')
      root.removeAttribute('data-kb')
    }
  }, [kb, on])
  return kb
}

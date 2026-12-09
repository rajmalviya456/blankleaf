import { useIsPhone, useIsTouch } from '../lib/media'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useStore } from 'zustand'
import { getActiveView } from '../features/editor/activeView'
import { refocus } from './refocus'
import { toastStore, type ToastItem } from './toast'

const toneClass: Record<ToastItem['tone'], string> = {
  info: 'border-border',
  warn: 'border-warn/60',
  error: 'border-danger/60',
}

/**
 * Focus was on a toast as it went (its Undo or Dismiss pressed): back to where it was before it
 * moved into the toasts, not to the page, where typing reaches nothing (WCAG 2.4.3). If that's
 * gone too, the note; on a touch-only phone only if the note had it, as that would raise the
 * keyboard put away.
 */
function giveFocusBack(cameFrom: RefObject<Element | null>) {
  const from = cameFrom.current
  if (refocus(from)) return
  const mouse =
    typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: fine)').matches
  if (mouse || from?.closest('.cm-editor')) getActiveView()?.focus()
}

function ToastView({ t, cameFrom }: { t: ToastItem; cameFrom: RefObject<Element | null> }) {
  const dismiss = () => toastStore.getState().dismiss(t.id)
  const touch = useIsTouch()
  const box = useRef<HTMLDivElement>(null)
  // While the pointer or keyboard focus is on it (reaching for Undo), it stays; the full time
  // starts again once they leave (WCAG 2.2.1), or when it's shown again (a toast with a key).
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const held = hover || focused
  useEffect(() => {
    if (!t.durationMs || held) return
    const timer = setTimeout(dismiss, t.durationMs)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, held])
  // Before it leaves the page, which would take the focus with it.
  useLayoutEffect(() => {
    const el = box.current
    return () => {
      if (el?.contains(document.activeElement)) giveFocusBack(cameFrom)
    }
  }, [cameFrom])

  return (
    // Not a live region itself: what it says is said in the Toaster's (useSaid).
    <div
      ref={box}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false)
      }}
      className={`pointer-events-auto flex max-w-sm items-start gap-3 rounded-lg border bg-bg-elev px-3 py-2.5 text-ui-12.5 text-fg shadow-lg ${toneClass[t.tone]}`}
    >
      {/* A long file name breaks rather than push the buttons off a narrow screen. */}
      <p className="min-w-0 flex-1 leading-snug wrap-anywhere">{t.msg}</p>
      {/* 44px on touch screens, as fingers need (a tablet's or touch laptop's too). */}
      {t.action && (
        <button
          type="button"
          onClick={() => {
            t.action?.run()
            dismiss()
          }}
          className={`shrink-0 font-medium text-accent hover:underline ${touch ? '-my-2 min-h-11 px-2' : ''}`}
        >
          {t.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        className={`grid shrink-0 place-items-center text-fg-faint hover:text-fg ${touch ? '-my-2.5 -mr-2 size-11' : ''}`}
      >
        <X size={13} />
      </button>
    </div>
  )
}

const none: ToastItem[] = []

/** What a screen reader says for a toast: its message, and what it offers. */
const spoken = (t: ToastItem) =>
  t.action ? `${t.msg}${/[.!?…]$/.test(t.msg) ? '' : '.'} ${t.action.label} available.` : t.msg

/**
 * The toasts whose words are in the Toaster's live regions. A live region that arrives with
 * its words in it goes unsaid, so the regions are there from the start and a toast's words go
 * in a moment after it shows. Out again a second later: the toast still shows them, and
 * reading through the page meets them there.
 */
function useSaid(): ToastItem[] {
  const [said, setSaid] = useState(none)
  useEffect(() => {
    let queued = [...toastStore.getState().toasts]
    let timer: ReturnType<typeof setTimeout> | undefined
    const sayQueued = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        setSaid(queued)
        queued = []
        timer = setTimeout(() => setSaid(none), 1000)
      }, 100)
    }
    if (queued.length) sayQueued()
    const stop = toastStore.subscribe((s, prev) => {
      const shown = s.toasts.filter((t) => !prev.toasts.includes(t))
      if (!shown.length) return
      queued.push(...shown)
      // Emptied first, so the same words again are said again.
      setSaid(none)
      sayQueued()
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [])
  return said
}

/** Whether a bottom sheet is open (phones only): its buttons sit where toasts usually show. */
/** Whether a sheet (phones) or a dialog (elsewhere) is open. */
function useSurfaceOpen(kind: 'sheet' | 'dialog'): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const check = () =>
      setOpen(!!document.querySelector(`[data-surface="${kind}"][data-state="open"]`))
    check()
    // They're portaled into <body>: one opening or closing adds or removes a child there.
    const watcher = new MutationObserver(check)
    watcher.observe(document.body, { childList: true })
    return () => watcher.disconnect()
  }, [kind])
  return open
}

/** Bottom-right stack of toasts (bottom middle over a dialog). Mount once at the app root. */
export function Toaster() {
  const toasts = useStore(toastStore, (s) => s.toasts)
  // Only ones still showing (not dismissed, nor replaced by one with their key). Errors are
  // said in the urgent region.
  const said = useSaid().filter((t) => toasts.includes(t))
  const words = (urgent: boolean) =>
    said
      .filter((t) => (t.tone === 'error') === urgent)
      .map(spoken)
      .join(' ')
  // Where focus was before it moved into the toasts: it goes back there (giveFocusBack).
  const cameFrom = useRef<Element | null>(null)
  // Phones: full width, above the toolbar and the on-screen keyboard, or at the top while a
  // sheet is open. Elsewhere: above the status bar, and the keyboard on a tablet.
  // Over an open dialog, the bottom middle: the corner would sit on the dialog's edge.
  const phone = useIsPhone()
  const surface = useSurfaceOpen(phone ? 'sheet' : 'dialog')
  const place = phone ? (surface ? 'top' : 'bottom') : surface ? 'middle' : 'corner'
  return (
    <section
      data-toaster
      // A landmark of its own, so toasts aren't loose content outside the page's regions.
      aria-label="Notifications"
      // A modal dialog hides the rest of the page from screen readers but leaves aria-live
      // elements alone, so this keeps toasts (and their Undo) reachable. "off": the live
      // regions inside do the announcing.
      aria-live="off"
      data-place={place}
      onFocus={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) cameFrom.current = e.relatedTarget
      }}
      // z-[60]: over dialogs and sheets (z-50), which open later in the page and would
      // otherwise cover a toast's Undo.
      className={
        phone
          ? `pointer-events-none fixed inset-x-3 z-[60] flex flex-col items-stretch gap-2 ${
              surface
                ? 'top-[calc(env(safe-area-inset-top)+12px)]'
                : 'bottom-[calc(var(--kb,0px)+56px+env(safe-area-inset-bottom))]'
            }`
          : surface
            ? 'pointer-events-none fixed bottom-[calc(var(--kb,0px)+1rem+env(safe-area-inset-bottom))] left-1/2 z-[60] flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-col items-center gap-2'
            : 'pointer-events-none fixed bottom-[calc(var(--kb,0px)+2.25rem+env(safe-area-inset-bottom))] right-[calc(0.75rem+env(safe-area-inset-right))] z-[60] flex flex-col items-end gap-2'
      }
    >
      {toasts.map((t) => (
        <ToastView key={t.id} t={t} cameFrom={cameFrom} />
      ))}
      <div role="status" aria-live="polite" className="sr-only">
        {words(false)}
      </div>
      <div aria-live="assertive" aria-atomic="true" className="sr-only">
        {words(true)}
      </div>
    </section>
  )
}

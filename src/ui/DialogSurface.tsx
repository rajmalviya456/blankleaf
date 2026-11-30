/**
 * The surface every dialog renders on: a centred dialog on laptops (exactly the classes the
 * dialog passes), a bottom sheet on phones. The sheet keeps the dialog's own padding/layout,
 * drops its centring and width, and adds a drag handle; dragging it down closes the dialog by
 * sending Escape, so each dialog's own close logic runs. A `page` (the phone Library) fills the
 * screen with exactly the classes it passes.
 *
 * Closing hands focus back to what had it when the dialog opened, or else to a dialog still
 * open under it, or else to the note.
 */
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import * as Dialog from '@radix-ui/react-dialog'
import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
} from 'react'
import { getActiveView } from '../features/editor/activeView'
import { composing } from '../lib/ime'
import { useIsPhone } from '../lib/media'
import { keepOpenOnToast } from './keepOpenOnToast'
import { refocus } from './refocus'
import { useDragToClose } from './useDragToClose'

type Props = ComponentPropsWithoutRef<typeof Dialog.Content> & {
  kind?: 'dialog' | 'alert'
  /** Full screen on a phone, not a sheet: its classes are used as they are. */
  page?: boolean
}

/** Classes that only position/size a centred dialog; dropped on a sheet. */
const PLACEMENT =
  /^(fixed|absolute|left-\S+|right-\S+|top-\S+|bottom-\S+|-?translate-[xy]-\S+|w-\S+|max-w-\S+|max-h-\S+|h-\S+|rounded-\S+|rounded|shadow(-\S+)?|border|border-border|z-\d+|z-\[[^\]]+\])$/

/**
 * Below its content, the sheet keeps the dialog's own bottom padding (--sheet-pb) and adds the
 * home bar's inset to it, less what the keyboard covers of it; never less than 0.5rem, so nothing
 * sits on the screen's edge. Its top is the handle's: a dialog's p-… pads only the other sides.
 */
const SHEET =
  'np-sheet fixed inset-x-0 bottom-[var(--kb,0px)] z-50 max-h-[calc(92dvh-var(--kb,0px))] overflow-y-auto rounded-t-2xl border-t border-border bg-bg-elev shadow-[0_-12px_40px_rgb(0_0_0/0.25)] pt-0 pb-[max(0.5rem,calc(var(--sheet-pb,0px)+max(0px,env(safe-area-inset-bottom)-var(--kb,0px))))] outline-none'

/** Classes that set a dialog's bottom padding, weakest first: as in Tailwind, pb-… wins. */
const BOTTOM_PADDING = ['p', 'py', 'pb']

function sheetClasses(laptop: string): { className: string; bottom?: string } {
  let rank = -1
  let bottom: string | undefined
  const kept = laptop.split(/\s+/).filter((c) => {
    if (!c || PLACEMENT.test(c)) return false
    const [, side, steps] = /^(p|py|pb)-(\d+(?:\.\d+)?)$/.exec(c) ?? []
    if (!side) return true
    if (BOTTOM_PADDING.indexOf(side) >= rank) {
      rank = BOTTOM_PADDING.indexOf(side)
      bottom = `calc(var(--spacing) * ${steps})`
    }
    // The sheet's own bottom padding takes it in; p-… and py-… still pad the other sides.
    return side !== 'pb'
  })
  return { className: `${SHEET} ${kept.join(' ')}`.trim(), bottom }
}

/** A mouse or trackpad is there: focusing the note won't pop up an on-screen keyboard. */
const finePointer = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: fine)').matches

/**
 * Where focus goes as a dialog closes. Dialogs here open from shortcuts and the store, not a
 * Radix trigger, so Radix would leave focus on <body>: typing then reaches nothing and Tab
 * starts again from the top. Focus that something else already took (a field a command
 * opened, another dialog) stays put.
 */
function returnFocus(e: Event, opener: Element | null) {
  // StrictMode replays effects while the dialog is still open: nothing is closing yet.
  if (e.target instanceof Node && e.target.isConnected) return
  e.preventDefault()
  const now = document.activeElement
  if (now && now !== document.body) return
  if (refocus(opener)) return
  // A dialog still open under this one (Settings, the phone Library) keeps focus: the note
  // behind it would take the typing while it can't be seen.
  const under = [...document.querySelectorAll<HTMLElement>('[data-surface][data-state="open"]')]
  if (under.length) return void under.at(-1)!.focus({ preventScroll: true })
  // Else the note, but on a touch-only phone only if it had focus: that would raise the
  // keyboard the reader had put away.
  if (finePointer() || opener?.closest('.cm-editor')) getActiveView()?.focus()
}

export const DialogSurface = forwardRef<HTMLDivElement, Props>(function DialogSurface(
  {
    kind = 'dialog',
    page = false,
    className = '',
    style,
    children,
    onInteractOutside,
    onEscapeKeyDown,
    onCloseAutoFocus,
    ...props
  },
  forwarded,
) {
  const phone = useIsPhone()
  const ref = useRef<HTMLDivElement>(null)
  useImperativeHandle(forwarded, () => ref.current as HTMLDivElement)
  // What had focus as the dialog opened. Read while rendering: a field inside with autoFocus
  // takes focus before any effect runs, and Radix then skips onOpenAutoFocus altogether.
  const [opener] = useState(() => document.activeElement)
  // Escape closes only the topmost layer: if a popup inside the sheet is open, the first one
  // closes that, so keep sending until the sheet itself has closed (a few at most).
  const drag = useDragToClose(() => {
    let tries = 4
    const escape = () => {
      const el = ref.current
      if (!el?.isConnected || el.dataset.state !== 'open' || tries-- === 0) return
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      setTimeout(escape, 0)
    }
    escape()
  })
  const rest = {
    ...props,
    onInteractOutside: (e: Parameters<NonNullable<Props['onInteractOutside']>>[0]) => {
      keepOpenOnToast(e)
      onInteractOutside?.(e)
    },
    // Escape in a field that uses it itself (a rename box, a search with text in it) is the
    // field's: the dialog stays open. Radix hears the key first, before the field does. One
    // that cancels what an input method is composing (Japanese, Chinese…) is the input method's.
    onEscapeKeyDown: (e: KeyboardEvent) => {
      if (
        composing({ nativeEvent: e, keyCode: e.keyCode }) ||
        (e.target instanceof Element && e.target.closest('[data-own-escape]'))
      )
        e.preventDefault()
      onEscapeKeyDown?.(e)
    },
    // A dialog that moves focus itself (calls preventDefault) keeps that.
    onCloseAutoFocus: (e: Event) => {
      onCloseAutoFocus?.(e)
      if (!e.defaultPrevented) returnFocus(e, opener)
    },
  }
  const Content = (kind === 'alert' ? AlertDialog.Content : Dialog.Content) as typeof Dialog.Content

  const sheet = phone && !page ? sheetClasses(className) : null
  return (
    <Content
      ref={ref}
      data-surface={page ? 'page' : sheet ? 'sheet' : 'dialog'}
      className={sheet ? sheet.className : className}
      style={sheet?.bottom ? ({ ...style, '--sheet-pb': sheet.bottom } as CSSProperties) : style}
      {...rest}
    >
      {/* The dialog's own content stays in the same place with or without the handle: turning
          the phone keeps it as it was, focus and all, rather than drawing it again. */}
      {sheet && (
        <div
          data-testid="sheet-handle"
          aria-hidden
          className="sticky top-0 z-10 -mb-2 flex h-6 cursor-grab touch-none items-center justify-center bg-bg-elev"
          {...drag}
        >
          <span className="h-1 w-9 rounded-full bg-fg-faint/50" />
        </div>
      )}
      {children}
    </Content>
  )
})

/**
 * In place of the share page when its own code didn't download (a flaky connection, or a deploy
 * since the link was opened). Without it the first paint would stay up for good, with the link
 * already out of the address bar. Plain DOM in the share page's look, so nothing more has to
 * load. Reload comes back to the shared note (the link waits in this tab, see shareEntry); Go to
 * my notes opens the notepad instead.
 */
import { forgetShare } from './shareEntry'

// As on the share page's cards (ShareView).
const CARD =
  'mx-auto mt-[14vh] w-[min(420px,calc(100vw-32px))] rounded-xl border border-border bg-bg-elev p-6 text-center shadow-xl'
const BUTTON =
  'flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-ui-12.5 text-fg hover:bg-bg-hover max-sm:h-11 max-sm:text-ui-14'
const PRIMARY =
  'flex h-8 items-center gap-1.5 rounded-md bg-accent px-4 text-ui-12.5 font-medium text-accent-fg max-sm:h-11 max-sm:text-ui-14'

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (className) el.className = className
  el.append(...children)
  return el
}

function button(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = node('button', className, label)
  b.type = 'button'
  b.onclick = () => onClick()
  return b
}

/** Show the message in `el` (the page's root), replacing what's there, with focus on its heading. */
export function showShareLoadFailed(
  el: HTMLElement,
  openApp: () => void,
  reload: () => void = () => location.reload(),
): void {
  // A heading that takes focus is a place to read from, not a control: no focus ring.
  const heading = node(
    'h1',
    'text-ui-15 font-semibold text-fg outline-none!',
    'Couldn’t load the shared note',
  )
  heading.tabIndex = -1
  const goToNotes = () => {
    // Done with the share page: from here on a reload opens the notepad. The message goes at
    // once, so it can't be pressed twice while the notepad loads.
    forgetShare()
    el.replaceChildren()
    openApp()
  }
  el.replaceChildren(
    node(
      'main',
      '',
      node(
        'div',
        CARD,
        heading,
        node(
          'div',
          'mt-2 space-y-3 text-ui-12.5 leading-snug text-fg-muted',
          node('p', '', 'Check your connection, then reload the page.'),
          node(
            'div',
            'flex justify-center gap-2',
            button(PRIMARY, 'Reload', reload),
            button(BUTTON, 'Go to my notes', goToNotes),
          ),
        ),
      ),
    ),
  )
  heading.focus()
}

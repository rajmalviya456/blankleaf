/**
 * The join view for a pad link (spec §6.2), over the booted app on a React root of its own.
 * Loaded only when a pad link is opened (see main.tsx and padEntry.ts), like sharePage.tsx.
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrokenPadLink, JoinPadView } from './JoinPadView'
import type { PadLinkParts } from './link'
import { forgetPadEntry } from './padEntry'

/**
 * Show the join view (or why the link can't be joined) over the app, on a React root of its own.
 * Joining, cancelling or closing it lets go of the link: a reload then opens the notepad. Returns
 * a function that removes it.
 */
export function showJoinPad(entry: PadLinkParts | 'invalid'): () => void {
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  let shown = true
  const remove = () => {
    if (!shown) return
    shown = false
    root.unmount()
    el.remove()
  }
  const done = () => {
    forgetPadEntry()
    remove()
  }
  root.render(
    <StrictMode>
      {entry === 'invalid' ? (
        <BrokenPadLink onClose={done} />
      ) : (
        <JoinPadView parts={entry} onJoined={done} onCancel={done} />
      )}
    </StrictMode>,
  )
  return remove
}

import { useState } from 'react'
import { composing } from '../../lib/ime'
import { getStore } from '../../store/store'
import { refocus } from '../../ui/refocus'
import { submitPendingQuery, typeWhileLoading } from './pendingQuery'

/**
 * Stand-in shown for the moment the command palette's code is loading. It takes the focus away
 * from the note at once, and what's typed goes into the palette's own text (ui.paletteQuery).
 */
export function PaletteLoading() {
  // What had focus before (read while rendering, before the field below takes it): closed
  // before the palette arrives, focus goes back there rather than to the page.
  const [opener] = useState(() => document.activeElement)
  return (
    <>
      <div className="np-overlay fixed inset-0 z-40" />
      <div className="fixed left-1/2 top-[14vh] z-50 w-[min(560px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-bg-elev shadow-2xl">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <input
            autoFocus
            role="combobox"
            aria-expanded={false}
            aria-label="Command palette"
            dir="auto"
            placeholder="Type a command or note title…"
            onChange={(e) => typeWhileLoading(e.target.value)}
            onKeyDown={(e) => {
              // Not an Enter or Escape that only confirms or cancels Japanese or Chinese input.
              if (composing(e)) return
              if (e.key === 'Enter') submitPendingQuery()
              if (e.key === 'Escape') {
                getStore().getState().setUi({ paletteOpen: false })
                refocus(opener)
              }
            }}
            className="h-11 flex-1 bg-transparent text-ui-14 text-fg outline-none placeholder:text-fg-faint"
          />
        </div>
      </div>
    </>
  )
}

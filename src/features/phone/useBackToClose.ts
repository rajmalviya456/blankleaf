/**
 * Lets the system Back button / gesture close phone overlays. Every overlay opened pushes one
 * history entry; Back pops it and closes that overlay. Closing from the UI removes the entry we
 * pushed. Only entries this hook pushed are ever removed, so share links and normal browser
 * navigation are untouched (entries left over by a reload are stepped over). Unmounting
 * (turning the phone, to the laptop layout) closes the phone's own sheets and steps back over
 * the entries; dialogs open over it stay open there.
 *
 * Closing one overlay and opening another in the same moment (Library → Settings) reuses the
 * closed overlay's entry instead of going back and pushing again: history.go() is async, and a
 * late Back would otherwise close the overlay that just opened. For the same reason a phone
 * layout that comes straight back (StrictMode mounts everything twice) takes over the entries
 * of the one that just went.
 */
import { useEffect } from 'react'
import { phoneStore, type PhoneOverlay } from './phoneStore'

/** The phone layout's own sheets (Library, Tabs…): the laptop layout has none of them. */
const phoneSheet = (o: PhoneOverlay) =>
  typeof o === 'string' || (o.kind !== 'app' && o.kind !== 'layer')

/** The entries a phone layout that just went leaves for one that mounts at once in its place. */
let leftBehind: { pushed: number; ignorePops: number } | null = null

export function useBackToClose(): void {
  useEffect(() => {
    let pushed = 0 // our entries currently in history
    let pendingBack = 0 // entries to remove once this tick settles
    let fromPop = false
    let ignorePops = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const flush = () => {
      timer = undefined
      if (pendingBack <= 0) return
      ignorePops++
      history.go(-pendingBack)
      pushed -= pendingBack
      pendingBack = 0
    }

    if (leftBehind) {
      ;({ pushed, ignorePops } = leftBehind)
      leftBehind = null
    } else {
      // A reload with a sheet open leaves our entries in history with nothing open: step back
      // over them, or the next Back press would do nothing visible.
      const stale = (history.state as { npOverlay?: unknown } | null)?.npOverlay
      if (typeof stale === 'number' && stale > 0) {
        ignorePops++
        history.go(-stale)
      }
    }
    // Open as this layout starts (a panel left open in the laptop layout): an entry each. Taken
    // over entries beyond that are stepped back over once this tick settles.
    const open = phoneStore.getState().stack.length
    while (pushed < open) history.pushState({ npOverlay: ++pushed }, '')
    if (pushed > open) {
      pendingBack = pushed - open
      timer = setTimeout(flush, 0)
    }

    const unsubscribe = phoneStore.subscribe((s) => {
      const depth = s.stack.length
      const live = pushed - pendingBack // entries that still belong to open overlays
      if (depth > live) {
        let grow = depth - live
        const reuse = Math.min(pendingBack, grow)
        pendingBack -= reuse
        grow -= reuse
        for (; grow > 0; grow--) history.pushState({ npOverlay: ++pushed }, '')
      } else if (depth < live) {
        const extra = live - depth
        if (fromPop) {
          pushed -= extra
          return
        }
        pendingBack += extra
        timer ??= setTimeout(flush, 0)
      }
    })

    const onPop = () => {
      if (ignorePops > 0) {
        ignorePops--
        return
      }
      if (pushed - pendingBack <= 0) return
      fromPop = true
      phoneStore.getState().close()
      fromPop = false
    }
    window.addEventListener('popstate', onPop)

    return () => {
      unsubscribe()
      window.removeEventListener('popstate', onPop)
      clearTimeout(timer)
      // Dialogs (Settings, Tags, a prompt…) stay open in the laptop layout: their own hooks take
      // their entries off as they let go, closing nothing.
      if (phoneStore.getState().stack.some(phoneSheet))
        phoneStore.setState((s) => ({ stack: s.stack.filter((o) => !phoneSheet(o)) }))
      const left = { pushed, ignorePops }
      leftBehind = left
      queueMicrotask(() => {
        if (leftBehind !== left) return // taken over
        leftBehind = null
        if (left.pushed > 0) history.go(-left.pushed)
      })
    }
  }, [])
}

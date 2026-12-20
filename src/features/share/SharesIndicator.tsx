import * as Popover from '@radix-ui/react-popover'
import { Share2, Users } from 'lucide-react'
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CodeLoader } from '../../app/CodeLoader'
import { lazyCode } from '../../app/lazyCode'
import type { ShareRow } from '../../db/db'
import { refocus } from '../../ui/refocus'
import { toast } from '../../ui/toast'
import { getActiveView } from '../editor/activeView'
import { livePadsLabel, useOwnedPads } from '../pad/useOwnedPads'
import { useCountdown } from './countdown'
import { getShareHost } from './shareStore'
import { useActiveShares } from './useActiveShares'

// The list loads the first time it opens: most visits share nothing.
const List = lazyCode(() => import('./SharesPopover').then((m) => m.SharesPopover))

const NONE: readonly string[] = []

/** Shares this window can't register with the sharing service yet (it keeps trying). */
function useReconnecting(): readonly string[] {
  return useSyncExternalStore(
    (cb) => getShareHost()?.subscribe(cb) ?? (() => {}),
    () => getShareHost()?.reconnecting() ?? NONE,
  )
}

/**
 * Status-bar "Sharing N notes" indicator with a popover of every active share (spec §5.2), and
 * of the live pads this browser started (live pads spec §6.5).
 */
export function SharesIndicator() {
  const shares = useActiveShares()
  const pads = useOwnedPads()
  const reconnecting = useReconnecting()
  const soonest = shares[0]
  const { label } = useCountdown(soonest?.expiresAt ?? 0)
  const previous = useRef<ShareRow[]>(shares)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(false)
  if (open && !seen) setSeen(true)

  // A share that disappears has ended (expired or stopped, here or in another window).
  useEffect(() => {
    const now = new Set(shares.map((r) => r.id))
    const ended = previous.current.filter((r) => !now.has(r.id))
    if (ended.length)
      toast(
        ended.length === 1
          ? `Share ended: “${ended[0].title || 'Untitled'}”`
          : `${ended.length} shares ended`,
      )
    previous.current = shares
  }, [shares])

  const none = !soonest && !pads.length
  // The last one ended with the list open: the next share doesn't open it by itself.
  if (none && open) setOpen(false)
  if (none) return null
  // While this window can't get through to the sharing service, its links can't be opened.
  const down = shares.filter((r) => reconnecting.includes(r.id)).length
  const sharing = !soonest
    ? null
    : shares.length === 1
      ? `Sharing 1 note · ${down ? 'reconnecting…' : `${label} left`}`
      : `Sharing ${shares.length} notes · ${down ? `${down} reconnecting…` : `next ends in ${label}`}`
  const live = livePadsLabel(pads.length)
  const text = [sharing, live].filter(Boolean).join(' · ')

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={trigger}
        aria-label={text}
        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-accent tabular-nums hover:bg-bg-hover"
      >
        {soonest ? <Share2 size={11} /> : <Users size={11} />}
        {text}
      </Popover.Trigger>
      {seen && (
        <Suspense fallback={null}>
          <CodeLoader
            code={List}
            name="Active shares"
            open={open}
            close={() => setOpen(false)}
            codeProps={{
              shares,
              pads,
              reconnecting,
              onLastStopped: () => {
                // Back to the indicator; with nothing left in it it's gone too, so to the note.
                if ((getShareHost()?.active().length || pads.length) && refocus(trigger.current))
                  return
                getActiveView()?.focus()
              },
            }}
          />
        </Suspense>
      )}
    </Popover.Root>
  )
}

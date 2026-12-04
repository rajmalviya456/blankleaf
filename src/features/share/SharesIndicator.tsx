import * as Popover from '@radix-ui/react-popover'
import { Share2, Users } from 'lucide-react'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ShareRow } from '../../db/db'
import { refocus } from '../../ui/refocus'
import { toast } from '../../ui/toast'
import { getActiveView } from '../editor/activeView'
import { useOwnedPads } from '../pad/useOwnedPads'
import { useCountdown } from './countdown'
import { getShareHost } from './shareStore'
import { useActiveShares } from './useActiveShares'
import { ActiveSharesList } from './ActiveSharesList'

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

  if (!soonest && !pads.length) return null
  // While this window can't get through to the sharing service, its links can't be opened.
  const down = shares.filter((r) => reconnecting.includes(r.id)).length
  const sharing = !soonest
    ? null
    : shares.length === 1
      ? `Sharing 1 note · ${down ? 'reconnecting…' : `${label} left`}`
      : `Sharing ${shares.length} notes · ${down ? `${down} reconnecting…` : `next ends in ${label}`}`
  const live = pads.length ? `${pads.length} live pad${pads.length === 1 ? '' : 's'}` : null
  const text = [sharing, live].filter(Boolean).join(' · ')

  return (
    <Popover.Root>
      <Popover.Trigger
        ref={trigger}
        aria-label={text}
        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-accent tabular-nums hover:bg-bg-hover"
      >
        {soonest ? <Share2 size={11} /> : <Users size={11} />}
        {text}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={6}
          aria-label="Active shares"
          role="dialog"
          className="z-50 max-h-[var(--radix-popover-content-available-height)] w-80 overflow-y-auto rounded-lg border border-border bg-bg-elev shadow-xl outline-none"
        >
          <div className="border-b border-border px-3 py-2 text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
            Active shares
          </div>
          <ActiveSharesList
            shares={shares}
            pads={pads}
            reconnecting={reconnecting}
            onLastStopped={() => {
              // Back to the indicator; with nothing left in it it's gone too, so to the note.
              if ((getShareHost()?.active().length || pads.length) && refocus(trigger.current))
                return
              getActiveView()?.focus()
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

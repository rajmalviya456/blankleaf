/**
 * A live pad's status ("Live · 3 here", "Waiting for someone…", …) with the people list it
 * opens (spec §6.3): in the status bar, and above the note on phones, which have no status bar.
 * Part of the pad UI chunk (padUi.ts), downloaded the first time a pad note shows; it reads the
 * pad host only once something else has loaded it.
 */
import * as Popover from '@radix-ui/react-popover'
import { Users } from 'lucide-react'
import { useCallback, useState } from 'react'
import { useIsTouch } from '../../lib/media'
import { useAppStore } from '../../store/store'
import { colorFor } from './colors'
import type { PadHost } from './padHost'
import { padStatusText, peopleHere, STATUS_ENDED, usePadPresence } from './padPresence'
import type { PadPeer } from './session'

const row = 'flex min-h-11 items-center gap-2 px-3 text-ui-13 text-fg'

/**
 * Whether the list scrolls (more people than fit, on a short screen): then it takes the focus
 * itself, so the keyboard can scroll to everyone. Watched as it resizes and as people come.
 */
function useOverflows() {
  const [over, setOver] = useState(false)
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1)
    check()
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    resized?.observe(el)
    const changed = new MutationObserver(check)
    changed.observe(el, { childList: true })
    window.addEventListener('resize', check)
    return () => {
      resized?.disconnect()
      changed.disconnect()
      window.removeEventListener('resize', check)
    }
  }, [])
  return [ref, over] as const
}

/**
 * Everyone here, with their colors, "(you)" and "(owner)": drawn only while the list is open.
 * Room for all 8 people a pad can hold, on all but the shortest screens.
 */
function PeopleList({ peers, host }: { peers: PadPeer[]; host: PadHost | null }) {
  const [ref, over] = useOverflows()
  // People with the same name ("Guest", say) are told apart for screen readers by number.
  const seen = new Map<string, number>()
  return (
    <ul
      ref={ref}
      aria-label="People in this pad"
      tabIndex={over ? 0 : undefined}
      className="max-h-[min(24rem,70vh)] overflow-y-auto py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      {peers.length ? (
        peers.map((p) => {
          const nth = (seen.get(p.name) ?? 0) + 1
          seen.set(p.name, nth)
          return (
            <li key={p.clientId} className={row}>
              {/* The person's cursor color (worked out here, not taken from them). */}
              <span
                aria-hidden
                style={{ backgroundColor: colorFor(p.clientId) }}
                className="size-2.5 shrink-0 rounded-full forced-color-adjust-none"
              />
              <span dir="auto" className="min-w-0 truncate">
                {p.name}
              </span>
              {nth > 1 && <span className="sr-only"> ({nth})</span>}
              {p.self && <span className="shrink-0 text-fg-muted"> (you)</span>}
              {p.owner && <span className="shrink-0 text-fg-muted"> (owner)</span>}
            </li>
          )
        })
      ) : (
        // Nobody's presence yet, not even this browser's: the list still says who you are.
        <li className={row}>
          <span dir="auto" className="min-w-0 truncate">
            {host?.getName() ?? 'You'}
          </span>
          <span className="shrink-0 text-fg-muted"> (you)</span>
        </li>
      )}
    </ul>
  )
}

export function PadStatus({
  noteId,
  side = 'top',
  className = '',
}: {
  noteId: string
  /** Where the people list opens: above the status bar, below the strip on phones. */
  side?: 'top' | 'bottom'
  className?: string
}) {
  const pad = useAppStore((s) => s.notes[noteId]?.pad)
  const touch = useIsTouch()
  const { host, status, peers } = usePadPresence(pad?.state === 'live' ? noteId : null)
  const text = padStatusText(pad, status, peopleHere(status, peers))
  if (!text) return null
  if (text === STATUS_ENDED)
    return <span className={`flex shrink-0 items-center gap-1 ${className}`}>{text}</span>
  const live = status?.s === 'live'
  return (
    <Popover.Root>
      <Popover.Trigger
        title="Who is here"
        className={[
          'flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 tabular-nums hover:bg-bg-hover hover:text-fg',
          live ? 'text-accent' : '',
          touch ? 'min-h-11 min-w-11' : '',
          className,
        ].join(' ')}
      >
        <Users size={11} aria-hidden />
        {text}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={side}
          align="end"
          sideOffset={6}
          aria-label="People here"
          className="z-50 max-h-[var(--radix-popover-content-available-height)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-border bg-bg-elev shadow-xl outline-none"
        >
          <div className="border-b border-border px-3 py-2 text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
            People here
          </div>
          <PeopleList peers={peers} host={host} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

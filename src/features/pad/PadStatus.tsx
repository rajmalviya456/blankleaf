/**
 * A live pad's status ("Live · 3 here", "Waiting for someone…", …) with the people list it
 * opens (spec §6.3): in the status bar, and above the note on phones, which have no status bar.
 * Start-up code: it reads the pad host only once something else has loaded it.
 */
import * as Popover from '@radix-ui/react-popover'
import { Users } from 'lucide-react'
import { useIsTouch } from '../../lib/media'
import { useAppStore } from '../../store/store'
import type { PadHost } from './padHost'
import { padStatusText, peopleHere, STATUS_ENDED, usePadPresence } from './padPresence'
import type { PadPeer } from './session'

const row = 'flex min-h-11 items-center gap-2 px-3 text-ui-13 text-fg'

/** Everyone here, with their colors, "(you)" and "(owner)": drawn only while the list is open. */
function PeopleList({ peers, host }: { peers: PadPeer[]; host: PadHost | null }) {
  return (
    <ul aria-label="People in this pad" className="max-h-80 overflow-y-auto py-1">
      {peers.length ? (
        peers.map((p) => (
          <li key={p.clientId} className={row}>
            {/* The person's cursor color; their name says who it is. */}
            <span
              aria-hidden
              style={{ backgroundColor: p.color }}
              className="size-2.5 shrink-0 rounded-full forced-color-adjust-none"
            />
            <span dir="auto" className="min-w-0 truncate">
              {p.name}
            </span>
            {p.self && <span className="shrink-0 text-fg-muted"> (you)</span>}
            {p.owner && <span className="shrink-0 text-fg-muted"> (owner)</span>}
          </li>
        ))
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
          className="z-50 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-border bg-bg-elev shadow-xl outline-none"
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

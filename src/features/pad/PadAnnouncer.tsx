/**
 * Tells screen readers who comes and goes in a live pad, and when it connects, waits or ends
 * (spec §6.7), through a polite live region, rate-limited as padAnnouncements.ts says. Remote
 * cursors are decorative; this and the people list are how everyone else is known about.
 */
import { useEffect, useRef, useState } from 'react'
import type { NotePad } from '../../domain/types'
import { useAppStore } from '../../store/store'
import { createPadAnnouncements, type PresenceSnapshot } from './padAnnouncements'
import { usePadPresence } from './padPresence'
import type { PadPeer, PadStatus } from './session'

/** Announcements kept in the region: new ones are added, so none cuts off the one before. */
const KEEP = 5

function snapshotOf(pad: NotePad, status: PadStatus | null, peers: PadPeer[]): PresenceSnapshot {
  const people = new Map(peers.filter((p) => !p.self).map((p) => [p.clientId, p.name]))
  if (pad.state === 'closed') return { status: 'ended', people }
  if (pad.state === 'left') return { status: 'gone', people }
  switch (status?.s) {
    case 'live':
      return { status: 'live', people }
    case 'waiting':
      return { status: 'waiting', people }
    case 'closed':
    case 'expired':
      return { status: 'ended', people }
    default:
      return { status: 'other', people }
  }
}

/** The live region for one note's pad; nothing is said for a note that isn't one. */
export function PadAnnouncer({ noteId }: { noteId: string }) {
  const pad = useAppStore((s) => s.notes[noteId]?.pad)
  const { status, peers } = usePadPresence(pad?.state === 'live' ? noteId : null)
  const [said, setSaid] = useState<{ id: number; text: string }[]>([])
  const announcer = useRef<ReturnType<typeof createPadAnnouncements> | null>(null)

  useEffect(() => {
    let n = 0
    const a = createPadAnnouncements((text) =>
      setSaid((list) => [...list.slice(1 - KEEP), { id: ++n, text }]),
    )
    announcer.current = a
    return () => {
      a.dispose()
      announcer.current = null
    }
  }, [noteId])

  useEffect(() => {
    if (pad) announcer.current?.update(snapshotOf(pad, status, peers))
  }, [noteId, pad, status, peers])

  return (
    <div aria-live="polite" data-testid="pad-announcer" className="sr-only">
      {said.map((s) => (
        <p key={s.id}>{s.text}</p>
      ))}
    </div>
  )
}

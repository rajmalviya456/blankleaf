import { Check, Copy } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { PadRow, ShareRow } from '../../db/db'
import { displayTitle } from '../../domain/title'
import { useAppStore } from '../../store/store'
import { toast } from '../../ui/toast'
import { getPadHost, padStore } from '../pad/padStore'
import { useCountdown } from './countdown'
import { getShareHost } from './shareStore'

const timeOf = (ts: number) =>
  new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

const NONE: readonly string[] = []

function ShareItem({
  row,
  reconnecting,
  onStop,
}: {
  row: ShareRow
  reconnecting: boolean
  onStop(button: HTMLElement): void
}) {
  const { msLeft, label } = useCountdown(row.expiresAt)
  const pct = Math.max(
    0,
    Math.min(100, (msLeft / Math.max(1, row.expiresAt - row.createdAt)) * 100),
  )
  const [copied, setCopied] = useState(false)
  const host = getShareHost()
  const title = row.title || 'Untitled'
  return (
    <li className="space-y-1.5 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-ui-12.5 text-fg">{title}</span>
        <span className="shrink-0 text-ui-11.5 tabular-nums text-fg-muted">{label} left</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-bg-hover">
        <div
          role="progressbar"
          aria-label={`Time left for ${title}`}
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="text-ui-11 text-fg-muted">
        {row.opens
          ? `Opened ${row.opens} time${row.opens === 1 ? '' : 's'}${row.lastOpenedAt ? ` · last at ${timeOf(row.lastOpenedAt)}` : ''}`
          : 'Not opened yet'}
        {row.password ? ' · password protected' : ''}
      </div>
      {reconnecting && (
        <div className="text-ui-11 text-warn">
          Reconnecting to the sharing service — the link can’t be opened until then.
        </div>
      )}
      {/* 44px tall on phones (the shares sheet), a little apart, 14px text; small in the laptop
          popover. */}
      <div className="flex items-center justify-end gap-1 text-ui-11 max-sm:gap-2 max-sm:text-ui-14">
        {/* Said along with the tick, and gone with it, so the next copy is said too. */}
        <span role="status" className="sr-only">
          {copied ? 'Message copied' : ''}
        </span>
        {/* Named after the note: with two shares, each one's buttons can be told apart. */}
        <button
          type="button"
          aria-label={`Copy message for ${title}`}
          onClick={async () => {
            if (!host) return
            try {
              await navigator.clipboard.writeText(host.messageFor(row))
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            } catch {
              toast('Couldn’t copy — open the share again to copy the link.', { tone: 'warn' })
            }
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-muted hover:bg-bg-hover hover:text-fg max-sm:min-h-11 max-sm:px-3 max-sm:text-ui-14"
        >
          {copied ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
          Copy message
        </button>
        <button
          type="button"
          data-stop
          aria-label={`Stop sharing ${title}`}
          onClick={(e) => onStop(e.currentTarget)}
          className="rounded px-1.5 py-0.5 text-danger hover:bg-bg-hover max-sm:min-h-11 max-sm:px-3 max-sm:text-ui-14"
        >
          Stop sharing
        </button>
      </div>
    </li>
  )
}

const PAD_NONE: PadRow[] = []

const dateTimeOf = (ts: number) =>
  new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** A live pad this browser started: copy its message again, or stop it. */
function PadItem({ row }: { row: PadRow }) {
  const title = useAppStore((s) => (s.notes[row.noteId] ? displayTitle(s.notes[row.noteId]) : ''))
  const [copied, setCopied] = useState(false)
  const name = title || 'Untitled'
  return (
    <li className="space-y-1.5 px-3 py-2.5">
      <div className="truncate text-ui-12.5 text-fg">{name}</div>
      <div className="text-ui-11 text-fg-muted">
        {row.exp ? `Ends ${dateTimeOf(row.exp * 1000)}` : 'No expiry'}
        {row.hasPassword ? ' · password protected' : ''}
      </div>
      <div className="flex items-center justify-end gap-1 text-ui-11 max-sm:gap-2 max-sm:text-ui-14">
        <span role="status" className="sr-only">
          {copied ? 'Message copied' : ''}
        </span>
        <button
          type="button"
          aria-label={`Copy message for ${name}`}
          onClick={async () => {
            const host = getPadHost()
            if (!host) return
            try {
              // Without the password: Blankleaf doesn't keep it.
              await navigator.clipboard.writeText(host.messageFor(row))
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            } catch {
              toast('Couldn’t copy the message.', { tone: 'warn' })
            }
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-fg-muted hover:bg-bg-hover hover:text-fg max-sm:min-h-11 max-sm:px-3 max-sm:text-ui-14"
        >
          {copied ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
          Copy message
        </button>
        {/* Asks first: the stop dialog says what stopping can and can't undo. */}
        <button
          type="button"
          aria-label={`Stop live pad ${name}`}
          onClick={() => padStore.getState().open(row.noteId, 'stop')}
          className="rounded px-1.5 py-0.5 text-danger hover:bg-bg-hover max-sm:min-h-11 max-sm:px-3 max-sm:text-ui-14"
        >
          Stop live pad…
        </button>
      </div>
    </li>
  )
}

/**
 * Every active share with its live countdown, copy and stop buttons, then the live pads this
 * browser started, each with Stop (popover and phone sheet).
 */
export function ActiveSharesList({
  shares,
  pads = PAD_NONE,
  reconnecting = NONE,
  onLastStopped,
}: {
  shares: ShareRow[]
  /** Live pads this browser started. */
  pads?: PadRow[]
  /** Shares this window can't register with the sharing service yet (it keeps trying). */
  reconnecting?: readonly string[]
  /** The last share here was stopped: focus has nowhere left in the list. */
  onLastStopped?: () => void
}) {
  const list = useRef<HTMLUListElement>(null)
  const padsHeading = useId()
  // A stopped share's row goes, Stop button and all: focus moves to the next share's Stop (or
  // the one before it), so it doesn't drop to the page.
  const stop = async (id: string, button: HTMLElement) => {
    const item = button.closest('li')
    const next = item?.nextElementSibling ?? item?.previousElementSibling
    await getShareHost()?.stop(id)
    const target = (next?.isConnected ? next : list.current)?.querySelector<HTMLElement>(
      '[data-stop]',
    )
    if (target) target.focus()
    else onLastStopped?.()
  }
  return (
    <>
      {shares.length > 0 && (
        <>
          <ul ref={list} className="max-h-80 divide-y divide-border overflow-y-auto">
            {shares.map((r) => (
              <ShareItem
                key={r.id}
                row={r}
                reconnecting={reconnecting.includes(r.id)}
                onStop={(button) => void stop(r.id, button)}
              />
            ))}
          </ul>
          <p className="border-t border-border px-3 py-2 text-ui-11 leading-snug text-fg-faint">
            Keep Blankleaf open until each link is opened — notes are sent from this browser.
          </p>
        </>
      )}
      {pads.length > 0 && (
        <section aria-labelledby={padsHeading}>
          <h3
            id={padsHeading}
            className={`px-3 py-2 text-ui-11 font-semibold uppercase tracking-wider text-fg-faint ${shares.length ? 'border-t border-border' : ''}`}
          >
            Live pads
          </h3>
          <ul className="max-h-60 divide-y divide-border overflow-y-auto">
            {pads.map((r) => (
              <PadItem key={r.id} row={r} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

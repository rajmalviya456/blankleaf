/**
 * Joining a live pad from its link (spec §6.2, §6.7): the guest's name and, if the link has one,
 * the password, then Join, which keeps trying while nobody is online or the pad is full. Laid out
 * like the start dialog (labels, focus order, Escape, focus return). Loaded only when a pad link
 * is opened, over the booted app (see joinPadPage.tsx).
 */
import * as Dialog from '@radix-ui/react-dialog'
import { Loader, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { getStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { field } from '../share/copyParts'
import { useCountdown } from '../share/countdown'
import type { PadLinkParts } from './link'
import type { JoinResult, PadPresence } from './padHost'
import type { JoinFailure } from './padJoin'
import type { PadStatus } from './session'
import { usePadHost } from './usePadHost'

/** As the pad host keeps it. */
const MAX_NAME_CHARS = 64

const primary =
  'flex h-8 items-center gap-1.5 rounded-md border border-transparent bg-accent px-4 text-ui-12 font-medium text-accent-fg disabled:opacity-40 aria-disabled:opacity-40'
const secondary = 'h-8 rounded-md border border-border px-3 text-ui-12 text-fg hover:bg-bg-hover'
const label = 'block text-ui-11 font-semibold uppercase tracking-wider text-fg-faint'

/** Anything else that stopped a join; the detail goes to the console. */
const COULD_NOT_JOIN = 'Couldn’t join. Try again.'

const FULL = 'This pad is full right now (8 people). Blankleaf will keep trying.'

/** What the join says while it keeps trying. */
const TRYING: Partial<Record<PadStatus['s'], string>> = {
  connecting: 'Connecting…',
  offline: 'Connecting…',
  waiting: 'Waiting for someone in this pad…',
  full: FULL,
  live: 'Opening the pad…',
}

/**
 * Why a join ended. Wording as the share receiver says it, where the two match. A final one
 * leaves nothing to try again.
 */
type PasswordFailure = Extract<JoinFailure, 'wrong-password' | 'cooldown'>
type OtherFailure = Exclude<JoinFailure, PasswordFailure>

const FAILED: Record<OtherFailure, { text: string; final?: boolean }> = {
  closed: { text: 'This pad was closed by its owner.', final: true },
  expired: { text: 'This live pad has expired. Ask the sender for a new link.', final: true },
  'too-large': { text: 'This pad reached its 5 MB limit.', final: true },
  full: { text: FULL },
  blocked: {
    text: 'Couldn’t connect to the other browsers in this pad. Some networks block direct connections — try another network (e.g. a phone hotspot).',
  },
  unavailable: {
    text: 'Couldn’t reach the sharing service. Check your connection and try again. If it keeps failing, reload the page.',
  },
  corrupt: { text: 'Couldn’t open this pad. The transfer was damaged. Try again.' },
}

type Phase =
  | { p: 'form' }
  | { p: 'joining'; status: PadStatus['s'] }
  | { p: 'password'; reason: PasswordFailure; retryAt?: number }
  | { p: 'failed'; reason: OtherFailure }
  | { p: 'error' }

/** Where a join that didn't get in leaves the view. */
const phaseAfter = (r: Extract<JoinResult, { ok: false }>): Phase =>
  r.reason === 'wrong-password' || r.reason === 'cooldown'
    ? { p: 'password', reason: r.reason, retryAt: r.retryAt }
    : { p: 'failed', reason: r.reason }

/** A link already past its expiry ends there, before anything is asked. */
const startPhase = (parts: PadLinkParts): Phase =>
  parts.exp > 0 && Date.now() >= parts.exp * 1000
    ? { p: 'failed', reason: 'expired' }
    : { p: 'form' }

/** The dialog both views use: focus starts on the first `data-autofocus` element. */
function JoinDialog({
  title,
  onClose,
  children,
}: {
  title: string
  onClose(): void
  children: ReactNode
}) {
  const surface = useRef<HTMLDivElement>(null)
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="np-overlay fixed inset-0 z-40" />
        <DialogSurface
          ref={surface}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            const first = surface.current?.querySelector<HTMLElement>('[data-autofocus]')
            if (!first) return
            e.preventDefault()
            first.focus()
          }}
          className="fixed left-1/2 top-[14vh] z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 rounded-xl border border-border bg-bg-elev shadow-2xl outline-none"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <Dialog.Title className="truncate pr-4 text-sm font-medium text-fg">
              {title}
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
            >
              <X size={15} />
            </Dialog.Close>
          </div>
          <div className="space-y-4 p-4">{children}</div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export interface JoinPadViewProps {
  parts: PadLinkParts
  /** The pad is in, open as the active tab. */
  onJoined(noteId: string): void
  /** Cancel, Escape or closing: any join still trying has stopped. */
  onCancel(): void
}

export function JoinPadView({ parts, onJoined, onCancel }: JoinPadViewProps) {
  const { host, error: loadError } = usePadHost()
  // null until something's typed: the remembered name shows once the host has loaded it.
  const [typed, setName] = useState<string | null>(null)
  const name = typed ?? host?.getName() ?? ''
  const [password, setPassword] = useState('')
  const [phase, setPhase] = useState<Phase>(() => startPhase(parts))
  // What this browser already has of the pad (undefined while it looks): one it's in reopens
  // with no password, as the note would.
  const [known, setKnown] = useState<PadPresence | undefined>(undefined)
  const ids = useId()
  const passwordField = useRef<HTMLInputElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  // Aborted when the view goes (and by Cancel): a join still trying stops.
  const whileOpen = useRef<AbortController | null>(null)
  useEffect(() => {
    const open = new AbortController()
    whileOpen.current = open
    return () => open.abort()
  }, [])

  const left = useCountdown(parts.exp * 1000)
  const retryAt = phase.p === 'password' ? phase.retryAt : undefined
  const wait = useCountdown(retryAt ?? 0)
  const cooling = retryAt !== undefined && !wait.expired
  const wrong = phase.p === 'password' && phase.reason === 'wrong-password'
  const final = phase.p === 'failed' && FAILED[phase.reason].final === true
  const joining = phase.p === 'joining'
  const askPassword = parts.hasPassword && known !== 'live'
  const needsPassword = askPassword && !password
  const checking = host !== null && known === undefined && !final

  // What the status line says (read out politely as it changes). The cool-down's countdown is
  // beside it, not in it: it changes every second.
  let said = ''
  if (phase.p === 'joining') said = TRYING[phase.status] ?? TRYING.connecting!
  else if (phase.p === 'error') said = COULD_NOT_JOIN
  else if (phase.p === 'failed') said = FAILED[phase.reason].text
  else if (wrong)
    said = cooling ? 'That password isn’t right.' : 'That password isn’t right. Try again.'
  else if (phase.p === 'password' && cooling) said = 'Too many wrong attempts.'
  const passwordProblem = wrong || (phase.p === 'password' && cooling)

  // A wrong password: back to its field, to type it again (Join is unavailable meanwhile, and
  // would drop focus). A final answer leaves only the way back to the notes.
  useEffect(() => {
    if (phase.p === 'password') {
      passwordField.current?.focus()
      passwordField.current?.select()
    } else if (phase.p === 'failed' && FAILED[phase.reason].final) closeButton.current?.focus()
  }, [phase])

  // Once the host is here: a pad this browser is in opens straight away; a closed one says so.
  useEffect(() => {
    if (!host || startPhase(parts).p === 'failed') return
    let alive = true
    void (async () => {
      let k: PadPresence = null
      try {
        k = await host.has(parts)
      } catch (e) {
        console.error('Blankleaf: couldn’t look up this pad', e)
      }
      if (!alive) return
      setKnown(k)
      if (k === 'closed') return setPhase({ p: 'failed', reason: 'closed' })
      if (k !== 'live') return
      setPhase({ p: 'joining', status: 'live' })
      try {
        // Stopped as any join is, when the view goes.
        const r = await host.join(parts, null, host.getName(), whileOpen.current?.signal)
        if (!alive) return
        if (r.ok) {
          getStore().getState().openNote(r.noteId)
          return onJoined(r.noteId)
        }
        // Gone meanwhile (left or deleted in another tab): ask as for any join.
        setKnown(null)
        setPhase(r.reason === 'wrong-password' ? { p: 'form' } : phaseAfter(r))
      } catch (e) {
        console.error('Blankleaf: couldn’t reopen the pad', e)
        if (alive) setPhase({ p: 'error' })
      }
    })()
    return () => {
      alive = false
    }
  }, [host, parts, onJoined])

  const join = async () => {
    const open = whileOpen.current
    if (!host || !open || checking || joining || final || cooling || needsPassword) return
    const ac = new AbortController()
    const stop = () => ac.abort(open.signal.reason)
    open.signal.addEventListener('abort', stop)
    setPhase({ p: 'joining', status: 'connecting' })
    try {
      const r = await host.join(
        parts,
        askPassword ? password : null,
        name,
        ac.signal,
        (s) => !ac.signal.aborted && setPhase({ p: 'joining', status: s.s }),
      )
      if (ac.signal.aborted) return
      if (r.ok) {
        getStore().getState().openNote(r.noteId)
        onJoined(r.noteId)
      } else setPhase(phaseAfter(r))
    } catch (e) {
      if (ac.signal.aborted) return
      console.error('Blankleaf: couldn’t join the pad', e)
      setPhase({ p: 'error' })
    } finally {
      open.signal.removeEventListener('abort', stop)
    }
  }

  const cancel = () => {
    whileOpen.current?.abort()
    onCancel()
  }

  const statusId = `${ids}-status`
  const waitId = `${ids}-wait`
  const nameHint = `${ids}-name-hint`

  return (
    <JoinDialog title="Join live pad" onClose={cancel}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void join()
        }}
      >
        <div className="space-y-1 text-ui-12.5 leading-snug text-fg">
          <p>
            Someone shared a live pad with you: a note you can read and edit together, live. It’s
            encrypted and goes straight between your browsers.
          </p>
          {parts.exp > 0 && !left.expired && (
            <p className="tabular-nums text-fg-muted">Link expires in {left.label}.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`${ids}-name`} className={label}>
            Your name
          </label>
          <input
            id={`${ids}-name`}
            // A link that's over from the start leaves nothing to fill in: focus goes to the way out.
            data-autofocus={!final || undefined}
            value={name}
            maxLength={MAX_NAME_CHARS}
            onChange={(e) => setName(e.target.value)}
            readOnly={joining}
            autoComplete="nickname"
            spellCheck={false}
            aria-describedby={nameHint}
            className={`${field} w-full font-sans`}
          />
          <p id={nameHint} className="text-ui-11.5 text-fg-muted">
            Shown to the people in the pad, next to your cursor.
          </p>
        </div>

        {askPassword && (
          <div className="space-y-1.5">
            <label htmlFor={`${ids}-password`} className={label}>
              Password
            </label>
            <input
              id={`${ids}-password`}
              ref={passwordField}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              readOnly={joining}
              autoComplete="off"
              // Read out with the field, where the next try is typed.
              aria-invalid={wrong || undefined}
              aria-describedby={
                passwordProblem
                  ? [statusId, cooling && waitId].filter(Boolean).join(' ')
                  : undefined
              }
              className={`${field} w-full`}
            />
          </div>
        )}

        {/* The same line all along, so each change in it is read out (politely). */}
        <div
          id={statusId}
          role="status"
          className={`flex items-center gap-1.5 text-ui-12 leading-snug ${
            phase.p === 'joining' ? 'text-fg-muted' : 'text-danger'
          } ${said ? '' : 'sr-only'}`}
        >
          {joining && <Loader size={12} aria-hidden="true" className="shrink-0 animate-spin" />}
          {said}
        </div>
        {/* Not a live region: the countdown in it changes every second. */}
        {cooling && (
          <p id={waitId} className="text-ui-12 tabular-nums text-warn">
            Try again in {wait.label}.
          </p>
        )}

        {loadError && (
          <p role="alert" className="text-ui-12 text-danger">
            {loadError}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            ref={closeButton}
            data-autofocus={final || undefined}
            onClick={cancel}
            className={secondary}
          >
            {final ? 'Go to my notes' : 'Cancel'}
          </button>
          {!final && (
            <button
              type="submit"
              disabled={needsPassword || cooling}
              // While it tries (or loads) it's only marked unavailable: `disabled` would throw
              // focus off it.
              aria-disabled={joining || checking || !host || undefined}
              className={primary}
            >
              Join
            </button>
          )}
        </div>
      </form>
    </JoinDialog>
  )
}

/** A pad link cut short (or mangled) on its way: there's nothing to join. */
export function BrokenPadLink({ onClose }: { onClose(): void }) {
  return (
    <JoinDialog title="This pad link is incomplete" onClose={onClose}>
      <p className="text-ui-12.5 leading-snug text-fg">
        Copy the whole link from the message you got, then open it again.
      </p>
      <div className="flex justify-end">
        <button type="button" data-autofocus onClick={onClose} className={primary}>
          Go to my notes
        </button>
      </div>
    </JoinDialog>
  )
}

/**
 * Start, stop or leave a live pad (spec §6.1, §6.4, §6.5, §6.7), laid out like the share dialog:
 * the same fields, copy buttons, focus order, Escape and focus return.
 */
import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import { Check, Loader, RefreshCw, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { displayTitle } from '../../domain/title'
import { useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { onRadioKey } from '../settings/radioKeys'
import { copiedSaid, copy, copyLater, field, ghost, type Said } from '../share/copyParts'
import { CopyButton } from '../share/CopyButton'
import { generatePassword, isPasswordValid } from '../share/password'
import type { CreatedPad, PadHost } from './padHost'
import { getPadHost, loadPadHost, padActionFor, padStore, type PadDialogMode } from './padStore'

const HOUR = 60 * 60_000
const EXPIRIES: { label: string; ms: number | null }[] = [
  { label: 'Never', ms: null },
  { label: '1 hour', ms: HOUR },
  { label: '2 hours', ms: 2 * HOUR },
  { label: '1 day', ms: 24 * HOUR },
  { label: '1 week', ms: 7 * 24 * HOUR },
]

/** As the pad host keeps it. */
const MAX_NAME_CHARS = 64

const primary =
  'flex h-8 items-center gap-1.5 rounded-md border border-transparent bg-accent px-4 text-ui-12 font-medium text-accent-fg disabled:opacity-40 aria-disabled:opacity-40'
const secondary = 'h-8 rounded-md border border-border px-3 text-ui-12 text-fg hover:bg-bg-hover'
const danger =
  'flex h-8 items-center gap-1.5 rounded-md border border-transparent bg-danger px-4 text-ui-12 font-medium text-danger-fg aria-disabled:opacity-40'

const close = () => padStore.getState().close()
const setBusy = (busy: boolean) => padStore.getState().setBusy(busy)

/** Whether the dialog is busy; never left busy once the view doing the work has gone. */
function useBusy(): boolean {
  useEffect(() => () => setBusy(false), [])
  return useStore(padStore, (s) => s.busy)
}
const messageOf = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)

/** The pad host, loading it if need be; an error message if it can't load. */
function useHost(): { host: PadHost | null; error: string | null } {
  const [host, setHost] = useState(getPadHost)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (host) return
    let alive = true
    loadPadHost().then(
      (h) => alive && setHost(h),
      (e: unknown) =>
        alive &&
        setError(messageOf(e, 'Couldn’t load live pads. Check your connection and try again.')),
    )
    return () => {
      alive = false
    }
  }, [host])
  return { host, error }
}

function Started({
  pad,
  password,
  copied,
}: {
  pad: CreatedPad
  /** Shown now only: it isn't stored, so it can't be copied again later. */
  password: string | null
  copied: boolean
}) {
  const [said, setSaid] = useState<Said | null>(null)
  // Said a moment after this view appears: screen readers read out what changes in a status
  // line, not the text it starts with.
  useEffect(() => {
    const t = setTimeout(
      () =>
        setSaid(
          copied
            ? { text: 'Message copied', ok: true }
            : { text: 'Couldn’t copy automatically — use the buttons', ok: false },
        ),
      100,
    )
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          aria-label="Link"
          readOnly
          value={pad.link}
          className={field}
          onFocus={(e) => e.target.select()}
        />
        <CopyButton
          text={pad.link}
          label="Copy link"
          onCopied={(ok) => setSaid(copiedSaid('link', ok))}
        />
      </div>
      {password && (
        <div className="flex gap-2">
          <input
            aria-label="Password"
            readOnly
            value={password}
            className={field}
            onFocus={(e) => e.target.select()}
          />
          <CopyButton
            text={password}
            label="Copy password"
            onCopied={(ok) => setSaid(copiedSaid('password', ok))}
          />
        </div>
      )}
      {/* The same line all along, so each change in it is read out. */}
      <div
        role="status"
        className={`flex items-center gap-1 text-ui-12 ${said?.ok ? 'text-ok' : 'text-warn'}`}
      >
        {said && (
          <>
            {said.ok && <Check size={12} />}
            {said.text}
          </>
        )}
      </div>
      {password && (
        <p className="text-ui-11.5 leading-snug text-fg-muted">
          Blankleaf doesn’t keep the password, so this is the only time it’s shown: copy it now. For
          confidential notes, send it another way (a call or a different app).
        </p>
      )}
      <p className="text-ui-11.5 leading-snug text-fg-muted">
        People can join while you or someone already in the pad has Blankleaf open.
      </p>
      <div className="flex justify-end pt-1">
        <button type="button" onClick={close} className={primary}>
          Done
        </button>
      </div>
    </div>
  )
}

function StartForm({ noteId }: { noteId: string }) {
  const { host, error: loadError } = useHost()
  // null until something's typed: the remembered name shows once the host has loaded it.
  const [typed, setName] = useState<string | null>(null)
  const name = typed ?? host?.getName() ?? ''
  const [expiry, setExpiry] = useState<number | null>(null)
  const [protect, setProtect] = useState(false)
  const [password, setPassword] = useState('')
  const busy = useBusy()
  const [error, setError] = useState<string | null>(null)
  const [started, setStarted] = useState<{
    pad: CreatedPad
    password: string | null
    copied: boolean
  } | null>(null)
  const passwordError = useId()
  const nameHint = useId()
  // Aborted when the dialog closes: nothing is copied for a pad started after that.
  const whileOpen = useRef<AbortSignal | null>(null)
  useEffect(() => {
    const open = new AbortController()
    whileOpen.current = open.signal
    return () => open.abort()
  }, [])

  if (started) return <Started {...started} />

  // Empty counts too: Start waits for a password while the switch is on.
  const tooShort = protect && !isPasswordValid(password)
  const canStart = !protect || isPasswordValid(password)

  const start = async () => {
    const signal = whileOpen.current
    if (!host || !signal || busy || !canStart) return
    setBusy(true)
    setError(null)
    const pw = protect ? password : null
    const starting = host.start(noteId, { password: pw, expiresInMs: expiry, name })
    // Safari only allows clipboard writes during the click itself, and starting takes a moment:
    // hand the clipboard a promise of the message now (falls back to writeText).
    const message = starting.then((p) => {
      signal.throwIfAborted()
      return p.message
    })
    message.catch(() => {}) // failure is reported below
    const viaPromise = copyLater(message)
    try {
      const pad = await starting
      const copied = (await viaPromise) || (!signal.aborted && (await copy(pad.message)))
      if (!signal.aborted) setStarted({ pad, password: pw, copied })
    } catch (e) {
      if (!signal.aborted) setError(messageOf(e, 'Couldn’t start the live pad.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor={`${nameHint}-name`}
          className="block text-ui-11 font-semibold uppercase tracking-wider text-fg-faint"
        >
          Your name
        </label>
        <input
          id={`${nameHint}-name`}
          data-autofocus
          value={name}
          maxLength={MAX_NAME_CHARS}
          onChange={(e) => setName(e.target.value)}
          autoComplete="nickname"
          spellCheck={false}
          aria-describedby={nameHint}
          className={`${field} w-full font-sans`}
        />
        <p id={nameHint} className="text-ui-11.5 text-fg-muted">
          Shown to the people in the pad, next to your cursor.
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
          Expires
        </div>
        <div role="radiogroup" aria-label="Expires" className="flex rounded-md bg-bg-sunken p-0.5">
          {EXPIRIES.map((e, i) => (
            <button
              key={e.label}
              type="button"
              role="radio"
              aria-checked={expiry === e.ms}
              // One Tab stop for the group; the arrow keys move along it (as in Settings).
              tabIndex={expiry === e.ms ? 0 : -1}
              onClick={() => setExpiry(e.ms)}
              onKeyDown={(k) =>
                onRadioKey(k, i, EXPIRIES.length, (to) => setExpiry(EXPIRIES[to].ms))
              }
              className={[
                'flex-1 rounded py-1.5 text-ui-12',
                // The chosen option's edge, not only its slightly lighter fill, shows it (3:1).
                expiry === e.ms
                  ? 'bg-bg-elev text-fg shadow-sm ring-1 ring-border-field'
                  : 'text-fg-muted hover:text-fg',
              ].join(' ')}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-ui-12.5 text-fg">Protect with password</div>
            <div className="text-ui-11.5 text-fg-muted">
              Off by default — a link sent privately is often enough
            </div>
          </div>
          <Switch.Root
            aria-label="Protect with password"
            checked={protect}
            onCheckedChange={(on) => {
              setProtect(on)
              // Turned on: a strong one to start from, which can be replaced.
              if (on && !password) setPassword(generatePassword())
            }}
            // Track and knob both have a 3:1 edge, so an off switch doesn't fade into the dialog.
            className="relative h-5 w-9 shrink-0 rounded-full border border-border-field bg-bg-hover transition-colors data-[state=checked]:border-accent data-[state=checked]:bg-accent"
          >
            <Switch.Thumb className="block size-4 translate-x-px rounded-full border border-border-field bg-white shadow transition-transform data-[state=checked]:translate-x-[17px] data-[state=checked]:border-white" />
          </Switch.Root>
        </div>
        {protect && (
          <div className="flex gap-2">
            <input
              aria-label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              // Read out with the field, where the fix is typed.
              aria-invalid={tooShort}
              aria-describedby={tooShort ? passwordError : undefined}
              className={field}
            />
            <button
              type="button"
              aria-label="New password"
              title="New password"
              onClick={() => setPassword(generatePassword())}
              className={ghost}
            >
              <RefreshCw size={13} />
            </button>
          </div>
        )}
        {tooShort && (
          <p id={passwordError} className="text-ui-11.5 text-danger">
            Use at least 8 characters.
          </p>
        )}
      </div>

      <p className="text-ui-11.5 leading-snug text-fg-muted">
        Anyone with the link{protect ? ' and password' : ''} can read and edit this note with you,
        live. It’s encrypted and goes straight between your browsers — no server stores it — and
        everyone who joins keeps a copy.
      </p>

      {(error ?? loadError) && (
        <p role="alert" className="text-ui-12 text-danger">
          {error ?? loadError}
        </p>
      )}

      <div className="flex items-center justify-end gap-3">
        {/* Live pads' code downloads the first time: said, so Start isn't silently inert. */}
        <span role="status" className="text-ui-11.5 text-fg-muted">
          {!host && !loadError ? 'Loading…' : busy ? 'Keep this open to see the link.' : ''}
        </span>
        <button
          type="button"
          disabled={!canStart}
          // While it works (or loads) it's only marked unavailable: `disabled` would throw focus
          // off it.
          aria-disabled={busy || !host || undefined}
          onClick={() => void start()}
          className={primary}
        >
          {busy && <Loader size={12} className="animate-spin" />}
          {busy ? 'Starting…' : 'Start live pad'}
        </button>
      </div>
    </div>
  )
}

/** Stop (owner) or leave (guest): says what that does, then does it. */
function Confirm({ noteId, mode }: { noteId: string; mode: 'stop' | 'leave' }) {
  const padId = useAppStore((s) => s.notes[noteId]?.pad?.id ?? null)
  const busy = useBusy()
  const [error, setError] = useState<string | null>(null)
  const stop = mode === 'stop'

  const confirm = async () => {
    if (busy || !padId) return
    setBusy(true)
    setError(null)
    try {
      const host = await loadPadHost()
      await (stop ? host.stop(padId) : host.leave(padId))
      setBusy(false)
      close()
    } catch (e) {
      setError(messageOf(e, stop ? 'Couldn’t stop the live pad.' : 'Couldn’t leave the pad.'))
      setBusy(false)
    }
  }

  const said: ReactNode = stop ? (
    <>
      <p>
        Stopping ends syncing for everyone, and the link stops working. People already in the pad
        keep the copy they already have, like a screenshot, and a modified browser could ignore the
        stop.
      </p>
      <p>Your note stays here as an ordinary note. Starting a pad again makes a new link.</p>
    </>
  ) : (
    <>
      <p>
        This browser stops syncing with the pad. Your copy stays here as a read-only note, which you
        can duplicate to edit.
      </p>
      <p>You can join again with the link while the pad is open.</p>
    </>
  )

  return (
    <div className="space-y-4">
      <div className="space-y-2 text-ui-12.5 leading-snug text-fg">{said}</div>
      {error && (
        <p role="alert" className="text-ui-12 text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" data-autofocus onClick={close} className={secondary}>
          Cancel
        </button>
        <button
          type="button"
          aria-disabled={busy || undefined}
          onClick={() => void confirm()}
          className={danger}
        >
          {busy && <Loader size={12} className="animate-spin" />}
          {stop ? (busy ? 'Stopping…' : 'Stop live pad') : busy ? 'Leaving…' : 'Leave pad'}
        </button>
      </div>
    </div>
  )
}

const TITLES: Record<PadDialogMode, string> = {
  start: 'Start live pad',
  stop: 'Stop live pad',
  leave: 'Leave pad',
}

/** The live pad dialog for the note `padStore` names. */
export function StartPadDialog() {
  const dialog = useStore(padStore, (s) => s.dialog)
  const busy = useStore(padStore, (s) => s.busy)
  // Busy, nothing closes it (Escape, a tap outside, ✕, Back): see padStore.busy.
  const holdOpen = (e: { preventDefault(): void }) => {
    if (padStore.getState().busy) e.preventDefault()
  }
  const noteId = dialog?.noteId ?? null
  const mode = dialog?.mode ?? 'start'
  const title = useAppStore((s) => (noteId && s.notes[noteId] ? displayTitle(s.notes[noteId]) : ''))
  // Deleted for good meanwhile (here or in another window), or a stop or leave that's no longer
  // this note's to make (done in another window): nothing left to do.
  const stale = useAppStore((s) => {
    if (noteId === null) return false
    const note = s.notes[noteId]
    return !note || (mode !== 'start' && padActionFor(note) !== mode)
  })
  useEffect(() => {
    if (stale) close()
  }, [stale, busy])
  const surface = useRef<HTMLDivElement>(null)

  return (
    <Dialog.Root open={dialog !== null} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="np-overlay fixed inset-0 z-40" />
        <DialogSurface
          ref={surface}
          aria-describedby={undefined}
          onEscapeKeyDown={holdOpen}
          onPointerDownOutside={holdOpen}
          onInteractOutside={holdOpen}
          // Focus starts on the first field (or, to stop or leave, on Cancel), not the close button.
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
              {TITLES[mode]} “{title}”
            </Dialog.Title>
            <Dialog.Close
              aria-label={busy ? 'Close (available when done)' : 'Close'}
              // Marked, not `disabled`: focus can still rest on it.
              aria-disabled={busy || undefined}
              onClick={holdOpen}
              className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg aria-disabled:opacity-40"
            >
              <X size={15} />
            </Dialog.Close>
          </div>
          <div className="p-4">
            {noteId &&
              (mode === 'start' ? (
                <StartForm key={noteId} noteId={noteId} />
              ) : (
                <Confirm key={`${noteId}:${mode}`} noteId={noteId} mode={mode} />
              ))}
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import { Check, Copy, Loader, RefreshCw, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useStore } from 'zustand'
import { displayTitle } from '../../domain/title'
import { formatBytes } from '../../lib/storageInfo'
import { useAppStore } from '../../store/store'
import { onRadioKey } from '../settings/radioKeys'
import { useCountdown } from './countdown'
import { packSnapshot } from './crypto'
import { MAX_SNAPSHOT_BYTES, type CreatedShare } from './host'
import { generatePassword, isPasswordValid } from './password'
import { getShareHost, shareStore } from './shareStore'
import { useActiveShares } from './useActiveShares'
import { DialogSurface } from '../../ui/DialogSurface'

const EXPIRIES = [
  { label: '5 min', ms: 5 * 60_000 },
  { label: '1 hour', ms: 60 * 60_000 },
  { label: '1 day', ms: 24 * 60 * 60_000 },
  { label: '7 days', ms: 7 * 24 * 60 * 60_000 },
]

const field =
  'h-8 min-w-0 flex-1 rounded-md border border-border-field bg-bg-sunken px-2.5 font-mono text-ui-12 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] aria-[invalid=true]:border-danger'
const ghost =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-ui-12 text-fg hover:bg-bg-hover'

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Start a clipboard write now with text that arrives later (ClipboardItem with a promise). */
function copyLater(text: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write)
    return Promise.resolve(false)
  try {
    const item = new ClipboardItem({
      'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })),
    })
    return navigator.clipboard.write([item]).then(
      () => true,
      () => false,
    )
  } catch {
    return Promise.resolve(false)
  }
}

/** Copies `text`, telling `onCopied` whether that worked (the dialog's status line says so). */
function CopyButton({
  text,
  label,
  onCopied,
}: {
  text: string
  label: string
  onCopied(ok: boolean): void
}) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={ghost}
      onClick={async () => {
        const ok = await copy(text)
        onCopied(ok)
        if (ok) {
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        }
      }}
    >
      {done ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
      {label}
    </button>
  )
}

/** What the status line says about the latest copy. */
type Said = { text: string; ok: boolean }

const copiedSaid = (what: 'link' | 'password', ok: boolean): Said =>
  ok
    ? { text: what === 'link' ? 'Link copied' : 'Password copied', ok }
    : { text: `Couldn’t copy — select the ${what} and copy it yourself`, ok }

function Created({
  share,
  createdAt,
  copied,
  canShareAgain,
  onNew,
}: {
  share: CreatedShare
  createdAt: number
  copied: boolean
  /** The note can be shared again once this link ends (it isn't locked). */
  canShareAgain: boolean
  onNew(): void
}) {
  const { msLeft, label, expired } = useCountdown(share.expiresAt)
  // No longer an active share: stopped here or in another window (or its note locked there),
  // or it expired a moment before the countdown's next tick.
  const gone = !useActiveShares().some((r) => r.id === share.id)
  const ended =
    expired || (gone && msLeft <= 1000)
      ? 'This link has expired — it no longer opens.'
      : gone
        ? 'Sharing stopped — this link no longer opens.'
        : null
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
  const total = Math.max(1, share.expiresAt - createdAt)
  const pct = Math.max(0, Math.min(100, (msLeft / total) * 100))
  const close = () => shareStore.getState().close()
  return (
    <div className="space-y-3">
      {!ended && (
        <>
          <div className="flex gap-2">
            <input
              aria-label="Link"
              readOnly
              value={share.link}
              className={field}
              onFocus={(e) => e.target.select()}
            />
            <CopyButton
              text={share.link}
              label="Copy link"
              onCopied={(ok) => setSaid(copiedSaid('link', ok))}
            />
          </div>
          {share.password && (
            <div className="flex gap-2">
              <input
                aria-label="Password"
                readOnly
                value={share.password}
                className={field}
                onFocus={(e) => e.target.select()}
              />
              <CopyButton
                text={share.password}
                label="Copy password"
                onCopied={(ok) => setSaid(copiedSaid('password', ok))}
              />
            </div>
          )}
        </>
      )}
      <div className="flex items-center gap-2 text-ui-12">
        {/* The same line all along, so each change in it is read out. */}
        <span
          role="status"
          className={`flex items-center gap-1 ${ended ? 'text-fg' : said?.ok ? 'text-ok' : 'text-warn'}`}
        >
          {ended ??
            (said && (
              <>
                {said.ok && <Check size={12} />}
                {said.text}
              </>
            ))}
        </span>
        {!ended && (
          <span className="ml-auto tabular-nums text-fg-muted">
            Expires in <b className="text-fg">{label}</b>
          </span>
        )}
      </div>
      {!ended && (
        <>
          <div className="h-1 overflow-hidden rounded-full bg-bg-hover">
            <div
              role="progressbar"
              aria-label="Time left"
              aria-valuenow={Math.round(pct)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear"
              style={{ width: `${pct}%` }}
            />
          </div>
          {share.password && (
            <p className="text-ui-11.5 leading-snug text-fg-muted">
              For confidential notes, send the password another way (a call or a different app).
              Sent together, it only protects against someone seeing just the link.
            </p>
          )}
          <p className="text-ui-11.5 leading-snug text-fg-muted">
            Keep Blankleaf open until they’ve opened it — the note is sent straight from this
            browser.
          </p>
        </>
      )}
      <div className="flex items-center gap-2 pt-1">
        {/* One button that changes when the link ends, so focus on it stays put. */}
        {(!ended || canShareAgain) && (
          <button
            type="button"
            onClick={
              ended
                ? onNew
                : async () => {
                    await getShareHost()?.stop(share.id)
                    close()
                  }
            }
            className={`h-8 rounded-md border border-border px-3 text-ui-12 hover:bg-bg-hover ${ended ? 'text-fg' : 'text-danger'}`}
          >
            {ended ? 'New link' : 'Stop sharing'}
          </button>
        )}
        <button
          type="button"
          onClick={close}
          className="ml-auto h-8 rounded-md border border-transparent bg-accent px-4 text-ui-12 font-medium text-accent-fg"
        >
          Done
        </button>
      </div>
    </div>
  )
}

function Options({ noteId }: { noteId: string }) {
  const note = useAppStore((s) => s.notes[noteId])
  const [expiry, setExpiry] = useState(EXPIRIES[0].ms)
  const [protect, setProtect] = useState(true)
  const [password, setPassword] = useState(() => generatePassword())
  const [size, setSize] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{
    share: CreatedShare
    at: number
    copied: boolean
  } | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const passwordError = useId()
  // Aborted when the dialog closes: a link still being made is cancelled, and nothing copied.
  const whileOpen = useRef<AbortSignal | null>(null)
  useEffect(() => {
    const open = new AbortController()
    whileOpen.current = open.signal
    return () => open.abort()
  }, [])

  useEffect(() => {
    let alive = true
    if (note) void packSnapshot(note).then((b) => alive && setSize(b.length))
    return () => {
      alive = false
    }
  }, [note])

  if (!note) return null
  if (created)
    return (
      <Created
        share={created.share}
        createdAt={created.at}
        copied={created.copied}
        canShareAgain={!note.locked}
        onNew={() => {
          // Back to the choices made last time, ready to make another link.
          flushSync(() => setCreated(null))
          createButton.current?.focus()
        }}
      />
    )

  const tooBig = size !== null && size > MAX_SNAPSHOT_BYTES
  const canCreate = !tooBig && (!protect || isPasswordValid(password))
  // Only once something's typed: an empty field isn't an error yet (Create waits for it).
  const tooShort = protect && password !== '' && !isPasswordValid(password)

  const create = async () => {
    const host = getShareHost()
    const signal = whileOpen.current
    if (!host || !signal || busy) return
    setBusy(true)
    setError(null)
    const at = Date.now()
    const sharing = host.create(note, {
      expiresInMs: expiry,
      password: protect ? password : null,
      signal,
    })
    // Safari only allows clipboard writes during the click itself, but the link takes a few
    // seconds; hand the clipboard a promise of the message now (falls back to writeText).
    // Closed meanwhile, the promise fails, so nothing reaches the clipboard.
    const message = sharing.then((sh) => {
      signal.throwIfAborted()
      return sh.message
    })
    message.catch(() => {}) // failure is reported below; don't leave this branch unhandled
    const viaPromise = copyLater(message)
    try {
      const share = await sharing
      const copied = (await viaPromise) || (!signal.aborted && (await copy(share.message)))
      if (!signal.aborted) setCreated({ share, at, copied })
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : 'Couldn’t create the link.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
          Link expires after
        </div>
        <div
          role="radiogroup"
          aria-label="Link expires after"
          className="flex rounded-md bg-bg-sunken p-0.5"
        >
          {EXPIRIES.map((e, i) => (
            <button
              key={e.ms}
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
              Recommended — a leaked link alone can’t be opened
            </div>
          </div>
          <Switch.Root
            aria-label="Protect with password"
            checked={protect}
            onCheckedChange={setProtect}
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
        Encrypted in your browser and sent straight to the person who opens the link — no server
        stores it. Anyone with the link{protect ? ' and password' : ''} can read it until it expires
        — and anyone who opens it before then can keep a copy.
      </p>

      {error && (
        <p role="alert" className="text-ui-12 text-danger">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <span className={`text-ui-11.5 ${tooBig ? 'text-danger' : 'text-fg-faint'}`}>
          {size === null ? 'Measuring…' : `Size: ${formatBytes(size)} of 5 MB`}
          {tooBig && ' — too large to share'}
        </span>
        <button
          ref={createButton}
          type="button"
          disabled={!canCreate}
          // While it works it's only marked unavailable: `disabled` would throw focus off it.
          aria-disabled={busy || undefined}
          onClick={() => void create()}
          className="ml-auto flex h-8 items-center gap-1.5 rounded-md border border-transparent bg-accent px-4 text-ui-12 font-medium text-accent-fg disabled:opacity-40 aria-disabled:opacity-40"
        >
          {busy && <Loader size={12} className="animate-spin" />}
          {busy ? 'Creating link…' : 'Create link'}
        </button>
      </div>
    </div>
  )
}

/** "Share note" popup (spec §5.1). */
export function ShareDialog() {
  const noteId = useStore(shareStore, (s) => s.dialogNoteId)
  const title = useAppStore((s) => (noteId && s.notes[noteId] ? displayTitle(s.notes[noteId]) : ''))
  // Deleted for good meanwhile (here or in another window): there's nothing left to share.
  const gone = useAppStore((s) => noteId !== null && !s.notes[noteId])
  useEffect(() => {
    if (gone) shareStore.getState().close()
  }, [gone])
  const host = getShareHost()
  return (
    <Dialog.Root open={noteId !== null} onOpenChange={(o) => !o && shareStore.getState().close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="np-overlay fixed inset-0 z-40" />
        <DialogSurface
          aria-describedby={undefined}
          className="fixed left-1/2 top-[14vh] z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 rounded-xl border border-border bg-bg-elev shadow-2xl outline-none"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <Dialog.Title className="truncate pr-4 text-sm font-medium text-fg">
              Share “{title}”
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
            >
              <X size={15} />
            </Dialog.Close>
          </div>
          <div className="p-4">
            {!host ? (
              <p className="text-ui-12.5 text-fg-muted">
                Sharing needs browser storage, which isn’t available in this window (for example in
                some private modes).
              </p>
            ) : (
              noteId && <Options key={noteId} noteId={noteId} />
            )}
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Choose a password for a note. A centred dialog on laptops, a bottom sheet on phones. */
import * as Dialog from '@radix-ui/react-dialog'
import { LockKeyhole, TriangleAlert } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { useStore } from 'zustand'
import { displayTitle } from '../../domain/title'
import { useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { toast, toastUntilSaved } from '../../ui/toast'
import { PASSWORD_MIN } from '../../domain/password'
import { lockNote, type Leftover, type LockResult } from './lockNote'
import { focusPassword, lockStore } from './lockStore'
import { padActionFor } from '../pad/padStore'
import { StopPadFirst } from './StopPadFirst'

const field =
  'h-9 w-full rounded-md border border-border-field bg-bg px-2.5 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11'

/** What a lock couldn't remove yet besides the note itself, in words. */
function stillThere(left: Leftover[]): string {
  const copies = left.filter((l) => l !== 'note')
  if (copies.length > 1) return 'Its earlier versions and share links couldn’t all be removed yet.'
  if (copies[0] === 'versions') return 'Its earlier versions couldn’t all be deleted yet.'
  if (copies[0] === 'links') return 'Its share links couldn’t all be stopped yet.'
  return ''
}

function Form({ noteId }: { noteId: string }) {
  const note = useAppStore((s) => s.notes[noteId])
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = () => lockStore.getState().close()

  const tooShort = password.length > 0 && password.length < PASSWORD_MIN
  const mismatch = repeat.length > 0 && repeat !== password
  const ready = password.length >= PASSWORD_MIN && repeat === password && understood

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    let result: LockResult
    try {
      result = await lockNote(noteId, password)
    } catch (err) {
      console.error('Blankleaf: could not lock the note', err)
      setBusy(false)
      toast('Couldn’t lock this note. Its text hasn’t changed.', { tone: 'error' })
      return
    }
    // Cancelled meanwhile: the dialog is closed already, maybe open for another note now.
    if (lockStore.getState().noteId !== noteId) return
    close()
    const { outcome, left } = result
    if (outcome === 'cancelled') return
    const done = outcome === 'locked' ? 'Note locked.' : 'This note is already locked.'
    const rest = stillThere(left)
    // Storage full: what's stored is still the readable note, until the locked one fits. Said
    // until dismissed.
    if (left.includes('note'))
      toastUntilSaved(
        'locked-copy',
        `Note locked here, but the locked copy isn’t saved yet: its readable text stays in this browser’s storage until there’s space. ${rest}${rest && ' '}Blankleaf will keep trying.`,
        { tone: 'warn', durationMs: 0 },
      )
    else if (!left.length) toast(done)
    else toast(`${done} ${rest} Blankleaf will try again.`, { tone: 'warn' })
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <LockKeyhole size={16} className="shrink-0 text-fg-muted" />
        <div className="min-w-0">
          <Dialog.Title className="text-sm font-medium text-fg">Lock with password</Dialog.Title>
          {note && (
            <p dir="auto" className="truncate text-ui-12 text-fg-muted">
              {displayTitle(note)}
            </p>
          )}
        </div>
      </div>
      <Dialog.Description className="flex gap-2 rounded-md bg-warn/10 p-2.5 text-ui-12.5 leading-snug text-fg">
        <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" />
        <span>
          <strong>If you forget this password, this note is gone for good.</strong> Nobody can reset
          it. Earlier versions are deleted and active share links stop.{' '}
          {/* Locking leaves tags as they are: in the notes list, the tag filter and search. */}
          {note?.tags?.length
            ? 'A title you chose and the note’s tags stay visible.'
            : 'A title you chose stays visible.'}
        </span>
      </Dialog.Description>
      <div className="flex flex-col gap-1 text-ui-12.5 text-fg-muted">
        <label htmlFor="lock-password">Password</label>
        <input
          id="lock-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={tooShort}
          aria-describedby={tooShort ? 'lock-password-error' : undefined}
          className={field}
          autoFocus
        />
        {tooShort && (
          <span id="lock-password-error" className="text-danger">
            Use at least {PASSWORD_MIN} characters.
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1 text-ui-12.5 text-fg-muted">
        <label htmlFor="lock-repeat">Repeat password</label>
        <input
          id="lock-repeat"
          type="password"
          autoComplete="new-password"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
          aria-invalid={mismatch}
          aria-describedby={mismatch ? 'lock-repeat-error' : undefined}
          className={field}
        />
        {mismatch && (
          <span id="lock-repeat-error" className="text-danger">
            The passwords don’t match.
          </span>
        )}
      </div>
      <label className="flex items-start gap-2 text-ui-12.5 text-fg max-sm:min-h-11">
        <input
          type="checkbox"
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
        />
        I understand a forgotten password can’t be recovered.
      </label>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={close}
          className="rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover max-sm:min-h-11"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ready}
          // While it locks it's only marked unavailable: `disabled` would throw focus off it.
          aria-disabled={busy || undefined}
          className="rounded-md bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg disabled:opacity-40 aria-disabled:opacity-40 max-sm:min-h-11"
        >
          {busy ? 'Locking…' : 'Lock note'}
        </button>
      </div>
    </form>
  )
}

export function LockDialog() {
  const noteId = useStore(lockStore, (s) => s.noteId)
  // A live pad note can't be locked: it asks to stop the pad (or leave it) first.
  const padFirst = useAppStore((s) => {
    const action = noteId ? padActionFor(s.notes[noteId]) : null
    return action === 'start' ? null : action
  })
  return (
    <Dialog.Root open={!!noteId} onOpenChange={(o) => !o && lockStore.getState().close()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          // Once focus is back where it can be: the note's text that had it is locked away now,
          // so its Password field takes it.
          onCloseAutoFocus={(e) => {
            if (!(e.target instanceof Node && e.target.isConnected)) setTimeout(focusPassword)
          }}
          className="fixed left-1/2 top-[14vh] z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 rounded-lg border border-border bg-bg-elev p-4 shadow-xl"
        >
          {noteId &&
            (padFirst ? (
              <StopPadFirst noteId={noteId} mode={padFirst} />
            ) : (
              <Form key={noteId} noteId={noteId} />
            ))}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

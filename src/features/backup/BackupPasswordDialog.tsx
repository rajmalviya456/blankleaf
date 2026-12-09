import * as Dialog from '@radix-ui/react-dialog'
import { useBackStackEntry } from '../phone/useBackStackEntry'
import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { setBackupPassword } from './backupKey'
import { backupPasswordStore } from './backupPasswordStore'
import { PASSWORD_MIN } from '../../domain/password'
import { useAppStore } from '../../store/store'
import type { PasswordAsk } from './backupPasswordStore'

const field =
  'mt-1 w-full rounded-md border border-border-field bg-bg px-2.5 py-1.5 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] aria-[invalid=true]:border-danger max-sm:h-11'

/** How long typing stops before a mistake is pointed out. */
const PAUSE_MS = 1000

const hint = (error: boolean) => `mt-1 text-ui-12 ${error ? 'text-danger' : 'text-fg-muted'}`

const SAVE: Record<string, string> = {
  export: 'Back up with password',
  folder: 'Turn on encrypted backup',
  set: 'Set password',
  change: 'Change password',
}

/**
 * Set (or change) the backup password that every backup file is encrypted with: a dialog of its
 * own, except while Settings is open, where it opens inside it (InlineBackupPassword) rather
 * than as a second window on top.
 */
export function BackupPasswordDialog() {
  const asking = useStore(backupPasswordStore, (s) => s.asking)
  const inSettings = useAppStore((s) => s.ui.settingsOpen)
  return <PasswordForm asking={inSettings ? null : asking} />
}

/** Settings › Data: the password form, under the row that asked for it (`when`). */
export function InlineBackupPassword({ when }: { when: PasswordAsk[] }) {
  const asking = useStore(backupPasswordStore, (s) => s.asking)
  const inSettings = useAppStore((s) => s.ui.settingsOpen)
  if (!inSettings || asking === null || !when.includes(asking)) return null
  return <PasswordForm asking={asking} inline />
}

function PasswordForm({
  asking,
  inline = false,
}: {
  asking: PasswordAsk | null
  inline?: boolean
}) {
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // Mistakes are pointed out once Repeat password has been typed in and the typing pauses or
  // moves on, not at the first letter.
  const [repeated, setRepeated] = useState(false)
  const [typing, setTyping] = useState(false)
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)
  const typed = () => {
    setTyping(true)
    clearTimeout(pause.current)
    pause.current = setTimeout(() => setTyping(false), PAUSE_MS)
  }
  const movedOn = () => {
    clearTimeout(pause.current)
    setTyping(false)
  }
  useEffect(() => () => clearTimeout(pause.current), [])
  const answer = backupPasswordStore.getState().answer
  const reset = () => {
    setPw('')
    setAgain('')
    setBusy(false)
    setFailed(false)
    setRepeated(false)
    movedOn()
  }
  const checked = repeated && !typing
  const tooShort = checked && pw.length < PASSWORD_MIN
  const mismatch = checked && again.length > 0 && pw !== again
  const ready = pw.length >= PASSWORD_MIN && pw === again
  const save = async () => {
    if (busy) return
    if (!ready) {
      // Enter with a mistake in it: pointed out now.
      setRepeated(true)
      movedOn()
      return
    }
    setBusy(true)
    setFailed(false)
    try {
      await setBackupPassword(pw)
    } catch (e) {
      console.error('Blankleaf: could not save the backup password', e)
      setBusy(false)
      setFailed(true)
      return
    }
    reset()
    answer('set')
  }
  // Saving without a password makes sense for a one-off file or a folder, not in Settings.
  const canSkip = asking === 'export' || asking === 'folder'
  const cancel = () => {
    // Not while the password is being saved: it takes effect either way.
    if (busy) return
    reset()
    answer('cancel')
  }
  // Phones: Back closes this form, not the dialog or sheet under it.
  useBackStackEntry(asking !== null, cancel)
  // Inline, the form goes away when it's done: focus goes back to the button that opened it.
  // Read while rendering: by the time effects run, autoFocus has moved focus into the form.
  const [opener] = useState(() => document.activeElement)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!inline) return
    const group = box.current
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body
      if ((lost || group?.contains(document.activeElement)) && opener instanceof HTMLElement)
        if (opener.isConnected) opener.focus()
    }
  }, [inline, opener])

  const title =
    asking === 'change' ? 'Change the backup password' : 'Protect your backups with a password'
  const body = (
    <>
      <div id="backup-password-why" className="mt-1.5 space-y-1.5 text-ui-12.5 text-fg-muted">
        <p>
          Backup files are encrypted with this password, so anyone who finds one can’t read your
          notes. This browser remembers it, so automatic backups keep working.
        </p>
        <p className="text-fg">
          Write it down: backups can’t be opened without it. Your notes here aren’t affected.
        </p>
        {asking === 'change' && (
          <p>Backups you already downloaded still open with the old password.</p>
        )}
      </div>
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {/* Each field's hint turns into its mistake, so nothing below moves as it shows. */}
        <div>
          <label className="block text-ui-12 text-fg-muted">
            Backup password
            <input
              type="password"
              autoComplete="new-password"
              autoFocus
              value={pw}
              onChange={(e) => {
                setPw(e.target.value)
                typed()
              }}
              onBlur={movedOn}
              aria-invalid={tooShort}
              aria-describedby="backup-password-length"
              className={field}
            />
          </label>
          <p id="backup-password-length" className={hint(tooShort)}>
            {tooShort
              ? `Use at least ${PASSWORD_MIN} characters.`
              : `At least ${PASSWORD_MIN} characters.`}
          </p>
        </div>
        <div>
          <label className="block text-ui-12 text-fg-muted">
            Repeat password
            <input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => {
                setAgain(e.target.value)
                setRepeated(true)
                typed()
              }}
              onBlur={movedOn}
              aria-invalid={mismatch}
              aria-describedby="backup-password-match"
              className={field}
            />
          </label>
          <p id="backup-password-match" className={hint(mismatch)}>
            {mismatch ? 'The passwords don’t match.' : 'Type it again to check for typos.'}
          </p>
        </div>
        {failed && (
          <p role="alert" className="text-ui-12 text-danger">
            The password couldn’t be saved in this browser. Try again.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          {canSkip && (
            <button
              type="button"
              onClick={() => {
                reset()
                answer('plain')
              }}
              className="mr-auto rounded-md px-2 py-1.5 text-ui-12 text-fg-muted underline-offset-2 hover:underline max-sm:min-h-11"
            >
              Back up without a password
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={cancel}
            className="rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover disabled:opacity-40 max-sm:min-h-11"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!ready}
            // While it saves it's only marked unavailable: `disabled` would throw focus off it.
            aria-disabled={busy || undefined}
            className="rounded-md bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg disabled:opacity-40 aria-disabled:opacity-40 max-sm:min-h-11"
          >
            {busy ? 'Encrypting…' : SAVE[asking ?? 'set']}
          </button>
        </div>
      </form>
    </>
  )

  if (inline)
    return (
      <div
        ref={box}
        role="group"
        aria-labelledby="backup-password-title"
        aria-describedby="backup-password-why"
        // Escape here cancels the form; Settings stays open (DialogSurface).
        data-own-escape
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
          e.preventDefault()
          cancel()
        }}
        className="mx-3 mb-3 rounded-lg border border-border bg-bg p-3"
      >
        <h3 id="backup-password-title" className="text-ui-13 font-medium text-fg">
          {title}
        </h3>
        {body}
      </div>
    )

  return (
    <Dialog.Root open={asking !== null} onOpenChange={(o) => !o && cancel()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby="backup-password-why"
          className="fixed left-1/2 top-[16vh] z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 rounded-xl border border-border bg-bg-elev p-4 shadow-2xl outline-none"
        >
          <Dialog.Title className="text-sm font-medium text-fg">{title}</Dialog.Title>
          {body}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

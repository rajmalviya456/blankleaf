import * as Dialog from '@radix-ui/react-dialog'
import { useId, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { getStore, useAppStore } from '../../store/store'
import { toast } from '../../ui/toast'
import { applyImport, unlockImport } from './actions'
import { sameSettings, type ImportPlan } from './backup'
import { importStore } from './importStore'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'

const plural = (n: number, word: string) => (n === 1 ? word : `${word}s`)

/**
 * The toast once a backup is in: how many notes came, how many went to Trash, whether its
 * settings came too, and the tabs that closed.
 */
function importedMessage(
  count: number,
  trashed: number,
  closed: number,
  settings: boolean,
): string {
  if (!count && settings) return 'Settings restored.'
  const where = !trashed ? '' : trashed === count ? ' to Trash' : `, ${trashed} of them to Trash`
  const tabs = closed ? ` ${closed} open ${plural(closed, 'tab')} closed.` : ''
  const restored = settings ? ' Settings restored.' : ''
  return `Imported ${count} ${plural(count, 'note')}${where}.${restored}${tabs}`
}

/** Locked copies left out because the note is a live pad here: what to do to bring them in. */
function livePadsKeptMessage(n: number): string {
  return n === 1
    ? '1 locked note wasn’t imported: it’s a live pad here. Stop the pad, then import again.'
    : `${n} locked notes weren’t imported: they’re live pads here. Stop the pads, then import again.`
}

/** Whether a write failed because the disk is full: Dexie wraps the browser's own error. */
function storageFull(e: unknown): boolean {
  for (let x = e, depth = 0; x && typeof x === 'object' && depth < 5; depth++) {
    const err = x as { name?: unknown; inner?: unknown }
    if (err.name === 'QuotaExceededError') return true
    x = err.inner
  }
  return false
}

/**
 * Summary of what a backup import will change, with an explicit Import button. Backups picked
 * together come one after another, each in a dialog of its own.
 */
export function ImportDialog() {
  const { open, fileName, shown, at, of, close } = useStore(importStore)

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && close()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          // Described by the summary, the password it needs, or why it can't be read (below).
          className="fixed left-1/2 top-[20vh] z-50 w-[min(400px,calc(100vw-32px))] -translate-x-1/2 rounded-xl border border-border bg-bg-elev p-4 shadow-2xl outline-none"
        >
          <Dialog.Title className="text-sm font-medium text-fg">
            {of > 1 ? `Import backup ${at} of ${of}` : 'Import backup'}
          </Dialog.Title>
          <p className="mt-0.5 truncate text-ui-11.5 text-fg-faint">{fileName}</p>
          {/* Each backup shown starts fresh, however the last one was closed. */}
          <Contents key={shown} />
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** The backup's summary and its Import button, or its password, or why it can't be read. */
function Contents() {
  const { plan, error, encrypted, close } = useStore(importStore)
  const [restoreDeleted, setRestoreDeleted] = useState(false)
  // Offered when they differ from the ones here, as the backup is shown (once they're in, they
  // don't). Ticked where nothing would be lost: this browser still has its first settings, as
  // when it's new or was just cleared.
  const [offerSettings] = useState(
    () => plan !== null && !sameSettings(plan.settings, getStore().getState().settings),
  )
  const [restoreSettings, setRestoreSettings] = useState(() =>
    sameSettings(getStore().getState().settings, DEFAULT_SETTINGS),
  )
  const settingsToo = offerSettings && restoreSettings
  const [password, setPassword] = useState('')
  const [wrong, setWrong] = useState(false)
  const wrongId = useId()
  const [opening, setOpening] = useState(false)
  const unlock = async () => {
    if (!password || opening) return
    setOpening(true)
    const ok = await unlockImport(password)
    setOpening(false)
    setWrong(!ok)
    if (ok) setPassword('')
  }
  const [importing, setImporting] = useState(false)
  // Set at once, so a second click before the button redraws finds it too.
  const busy = useRef(false)
  const runImport = async (plan: ImportPlan) => {
    if (busy.current) return
    busy.current = true
    setImporting(true)
    const before = getStore().getState()
    const ids = [...plan.add, ...plan.update, ...(restoreDeleted ? plan.deletedRestorable : [])]
    /** What came in, what went to Trash with it, and the tabs that closed as it did. */
    const imported = (count: number) => {
      const { notes } = getStore().getState()
      const trashed = ids.filter(
        (n) => notes[n.id]?.deletedAt != null && before.notes[n.id]?.deletedAt == null,
      )
      const closed = trashed.filter((n) => before.session.openTabIds.includes(n.id))
      return importedMessage(count, trashed.length, closed.length, settingsToo)
    }
    try {
      const { count, livePadsKept } = await applyImport(plan, restoreDeleted, settingsToo)
      // Closed while it ran, the next backup may be showing now: that one stays open.
      if (importStore.getState().plan === plan) close()
      if (livePadsKept)
        toast(`${imported(count)} ${livePadsKeptMessage(livePadsKept)}`, { tone: 'warn' })
      else toast(imported(count))
    } catch (e) {
      // The notes come in first, then the backup's earlier versions are saved: that's what a
      // full disk stops. The notes are here, so it closes, saying what wasn't kept.
      console.error('Blankleaf: could not finish importing the backup', e)
      if (importStore.getState().plan === plan) close()
      const { notes } = getStore().getState()
      const count = ids.filter((n) => notes[n.id] !== before.notes[n.id]).length
      const done = count || settingsToo ? `${imported(count)} ` : ''
      const rest = storageFull(e)
        ? 'Earlier versions from the backup weren’t kept: this browser’s storage is full.'
        : 'Some of it couldn’t be saved.'
      toast(done + rest, { tone: 'warn', durationMs: 0 })
    } finally {
      busy.current = false
      setImporting(false)
    }
  }

  const nothing = plan && !plan.add.length && !plan.update.length && !plan.deletedRestorable.length
  // Notes in Trash in the backup go to Trash here, closing their tabs: they're not "new".
  const toTrash = new Set(plan?.toTrash)
  const added = plan ? plan.add.filter((n) => !toTrash.has(n.id)).length : 0
  const updated = plan ? plan.update.filter((n) => !toTrash.has(n.id)).length : 0
  const closing = useAppStore(
    (s) => plan?.toTrash.filter((id) => s.session.openTabIds.includes(id)).length ?? 0,
  )

  return (
    <>
      {encrypted ? (
        <form
          className="mt-3 space-y-2 text-ui-12.5 text-fg-muted"
          onSubmit={(e) => {
            e.preventDefault()
            void unlock()
          }}
        >
          <Dialog.Description>
            This backup is encrypted. Enter the backup password it was saved with.
          </Dialog.Description>
          <label className="block text-ui-12">
            Backup password
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              // Read out with the field, where it's typed again.
              aria-invalid={wrong}
              aria-describedby={wrong ? wrongId : undefined}
              onChange={(e) => {
                setPassword(e.target.value)
                setWrong(false)
              }}
              className="mt-1 w-full rounded-md border border-border-field bg-bg px-2.5 py-1.5 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11"
            />
          </label>
          {wrong && (
            <p id={wrongId} role="alert" className="text-danger">
              That password isn’t right. Try again.
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Dialog.Close className="rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover max-sm:min-h-11">
              Cancel
            </Dialog.Close>
            <button
              type="submit"
              disabled={!password}
              // While it checks it's only marked unavailable: `disabled` would throw focus off it.
              aria-disabled={opening || undefined}
              className="rounded-md border border-transparent bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg disabled:opacity-40 aria-disabled:opacity-40 max-sm:min-h-11"
            >
              {opening ? 'Opening…' : 'Open backup'}
            </button>
          </div>
        </form>
      ) : error ? (
        <Dialog.Description role="alert" className="mt-3 text-ui-12.5 text-danger">
          {error} Nothing was changed.
        </Dialog.Description>
      ) : plan ? (
        <div className="mt-3 space-y-2 text-ui-12.5 text-fg-muted">
          <Dialog.Description asChild>
            <div className="space-y-2">
              <ul className="space-y-0.5">
                {added > 0 && (
                  <li>
                    <strong className="text-fg">{added} new</strong> {plural(added, 'note')} will be
                    added
                  </li>
                )}
                {updated > 0 && (
                  <li>
                    <strong className="text-fg">{updated} updated</strong> — the backup copy is
                    newer
                  </li>
                )}
                {toTrash.size > 0 && (
                  <li>
                    <strong className="text-fg">
                      {toTrash.size} {toTrash.size === 1 ? 'goes' : 'go'} to Trash
                    </strong>{' '}
                    — {toTrash.size === 1 ? 'it’s' : 'they’re'} in Trash in the backup
                  </li>
                )}
                {closing > 0 && (
                  <li>
                    {toTrash.size === 1
                      ? 'It’s open here: its tab will close'
                      : closing === 1
                        ? '1 of them is open here: its tab will close'
                        : `${closing} of them are open here: their tabs will close`}
                  </li>
                )}
                {plan.olderSkipped > 0 && (
                  <li>{plan.olderSkipped} skipped — your copy here is newer</li>
                )}
                {plan.unchanged > 0 && <li>{plan.unchanged} already up to date</li>}
              </ul>
              {nothing && !plan.deletedRestorable.length && (
                <p>
                  {offerSettings
                    ? 'Every note in this backup is already here.'
                    : 'Everything in this backup is already here.'}
                </p>
              )}
            </div>
          </Dialog.Description>
          {plan.deletedRestorable.length > 0 && (
            <label className="flex items-start gap-2 rounded-md bg-bg-sunken p-2 max-sm:min-h-11">
              <input
                type="checkbox"
                checked={restoreDeleted}
                onChange={(e) => setRestoreDeleted(e.target.checked)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span>
                Also restore {plan.deletedRestorable.length}{' '}
                {plural(plan.deletedRestorable.length, 'note')} you permanently deleted here
              </span>
            </label>
          )}
          {offerSettings && (
            <label className="flex items-start gap-2 rounded-md bg-bg-sunken p-2 max-sm:min-h-11">
              <input
                type="checkbox"
                checked={restoreSettings}
                onChange={(e) => setRestoreSettings(e.target.checked)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span>Also restore settings (theme, fonts, …)</span>
            </label>
          )}
        </div>
      ) : null}

      <div className={encrypted ? 'hidden' : 'mt-4 flex justify-end gap-2'}>
        <Dialog.Close className="rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover max-sm:min-h-11">
          {error || (nothing && !offerSettings) ? 'Close' : 'Cancel'}
        </Dialog.Close>
        {plan && !error && (
          <button
            type="button"
            disabled={Boolean(nothing) && !restoreDeleted && !settingsToo}
            // While it works it's only marked unavailable: `disabled` would throw focus off it.
            aria-disabled={importing || undefined}
            onClick={() => void runImport(plan)}
            className="rounded-md border border-transparent bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg disabled:opacity-40 aria-disabled:opacity-40 max-sm:min-h-11"
          >
            {importing ? 'Importing…' : 'Import'}
          </button>
        )}
      </div>
    </>
  )
}

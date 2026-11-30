/**
 * Code that downloads on first use: the dialogs, the lock screen, the phone's sheets. A download
 * can fail (offline before it was saved for offline use, or replaced by a newer version of
 * Blankleaf); then the rest of the app carries on, and the next try downloads it again.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import { flushStorage } from '../store/dataReset'
import { toast, toastStore } from '../ui/toast'

/** A download that failed. */
export class CodeLoadError extends Error {
  /** Had the focus when the download started (a stand-in shown meanwhile may have taken it). */
  readonly opener: Element | null
  constructor(cause: unknown, opener: Element | null) {
    super('Part of Blankleaf’s code didn’t download', { cause })
    this.opener = opener
  }
}

export interface LazyCode<P = object> {
  load: () => Promise<ComponentType<P>>
  /** This try's code: React.lazy keeps a failed download, so each try gets a lazy() of its own. */
  Code: LazyExoticComponent<ComponentType<P>>
  /** Tries that have failed. */
  failures: number
  /** The last message about it, which a new one replaces. */
  toastId?: number
}

const tryLoading = <P>(load: () => Promise<ComponentType<P>>) =>
  lazy(() => {
    const opener = document.activeElement
    return load().then(
      (Code) => ({ default: Code }),
      (e: unknown) => {
        throw new CodeLoadError(e, opener)
      },
    )
  })

export const lazyCode = <P = object>(load: () => Promise<ComponentType<P>>): LazyCode<P> => ({
  load,
  Code: tryLoading(load),
  failures: 0,
})

/**
 * After a failed try: the next one downloads again. True when trying again won't help, but
 * reloading will: it failed before and the browser is online. Some browsers (Chromium) keep a
 * failed download until the page loads again.
 */
export function failedTry<P>(code: LazyCode<P>): boolean {
  code.Code = tryLoading(code.load)
  code.failures++
  return code.failures > 1 && navigator.onLine
}

/**
 * Load Blankleaf again. Every note is written to storage first; the page going away would save
 * them too (see persistence), this just doesn't leave it to the last moment.
 */
export function reloadApp(): void {
  void flushStorage().finally(() => location.reload())
}

/** Say `name` couldn't open, and how to get it: in place of an earlier message about `code`. */
export function couldntOpen<P>(code: LazyCode<P>, name: string, reload: boolean): void {
  if (code.toastId !== undefined) toastStore.getState().dismiss(code.toastId)
  code.toastId = reload
    ? toast(`Couldn’t open ${name} — reload Blankleaf, then try again.`, {
        tone: 'warn',
        action: { label: 'Reload', run: reloadApp },
      })
    : toast(`Couldn’t open ${name} — check your connection, then try again.`, { tone: 'warn' })
}

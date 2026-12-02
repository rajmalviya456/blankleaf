/** Clipboard helpers and field styles shared by the share and live pad dialogs. */

export const field =
  'h-8 min-w-0 flex-1 rounded-md border border-border-field bg-bg-sunken px-2.5 font-mono text-ui-12 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] aria-[invalid=true]:border-danger'
export const ghost =
  'flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-ui-12 text-fg hover:bg-bg-hover'

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Start a clipboard write now with text that arrives later (ClipboardItem with a promise). */
export function copyLater(text: Promise<string>): Promise<boolean> {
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

/** What a dialog's status line says about the latest copy. */
export type Said = { text: string; ok: boolean }

export const copiedSaid = (what: 'link' | 'password', ok: boolean): Said =>
  ok
    ? { text: what === 'link' ? 'Link copied' : 'Password copied', ok }
    : { text: `Couldn’t copy — select the ${what} and copy it yourself`, ok }

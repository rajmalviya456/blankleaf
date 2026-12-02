import { createStore } from 'zustand'

export type ToastTone = 'info' | 'warn' | 'error'

export interface ToastAction {
  label: string
  run(): void
}

export interface ToastItem {
  id: number
  msg: string
  tone: ToastTone
  action?: ToastAction
  /** 0 = stays until dismissed. */
  durationMs: number
  key?: string
}

export interface ToastOptions {
  action?: ToastAction
  tone?: ToastTone
  durationMs?: number
  /**
   * One toast per key: a new one takes the place of the one showing, and is said again with its
   * time started again, rather than stacking on it.
   */
  key?: string
}

interface ToastState {
  toasts: ToastItem[]
  push(t: Omit<ToastItem, 'id'>): number
  dismiss(id: number): void
  clear(): void
}

let nextId = 1
const MAX_TOASTS = 4
/**
 * How long a toast with an action shows: the Undo window after a move to Trash (a live pad
 * trashed then closes when it ends, see closePadsOfTrashedNotes).
 */
export const TRASH_UNDO_MS = 8000

export const toastStore = createStore<ToastState>()((set, get) => ({
  toasts: [],
  push(t) {
    const same = t.key === undefined ? undefined : get().toasts.find((x) => x.key === t.key)
    if (same) {
      // In its place, with its id: focus on it stays there, and its id still dismisses it.
      set({ toasts: get().toasts.map((x) => (x === same ? { ...t, id: same.id } : x)) })
      return same.id
    }
    const id = nextId++
    let toasts = [...get().toasts, { ...t, id }]
    // Keep the stack short, newest last. The oldest passing message makes room first: one that
    // stays until dismissed (a new version, a storage problem) only makes room for another one
    // like it, so a few "Copied"s never take the update prompt away.
    while (toasts.length > MAX_TOASTS) {
      const older = toasts.slice(0, -1)
      const drop = older.find((x) => x.durationMs) ?? (t.durationMs ? undefined : older[0])
      if (!drop) break
      toasts = toasts.filter((x) => x !== drop)
    }
    set({ toasts })
    return id
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  },
  clear() {
    set({ toasts: [] })
  },
}))

/** Show a small non-blocking message. Returns its id (for dismiss). */
export function toast(msg: string, opts: ToastOptions = {}): number {
  return toastStore.getState().push({
    msg,
    tone: opts.tone ?? 'info',
    action: opts.action,
    durationMs: opts.durationMs ?? (opts.action ? TRASH_UNDO_MS : 4000),
    key: opts.key,
  })
}

/** Take away the toast with this key, if one is showing. */
export function dismissByKey(key: string): void {
  const { toasts } = toastStore.getState()
  if (toasts.some((t) => t.key === key))
    toastStore.setState({ toasts: toasts.filter((t) => t.key !== key) })
}

const untilSaved = new Set<string>()

/**
 * Say something about changes that aren't saved yet ("Couldn’t save", why "Not saved", a locked
 * note's copy that isn't stored yet): one at a time for each key, and taken away once saving
 * works again.
 */
export function toastUntilSaved(key: string, msg: string, opts: ToastOptions = {}): number {
  untilSaved.add(key)
  return toast(msg, { ...opts, key })
}

/** Saving works again (persistence): what toastUntilSaved said is out of date. */
export function savingWorksAgain(): void {
  for (const key of untilSaved) dismissByKey(key)
}

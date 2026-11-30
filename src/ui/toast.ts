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
}

export interface ToastOptions {
  action?: ToastAction
  tone?: ToastTone
  durationMs?: number
}

interface ToastState {
  toasts: ToastItem[]
  push(t: Omit<ToastItem, 'id'>): number
  dismiss(id: number): void
  clear(): void
}

let nextId = 1
const MAX_TOASTS = 4

export const toastStore = createStore<ToastState>()((set, get) => ({
  toasts: [],
  push(t) {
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
    durationMs: opts.durationMs ?? (opts.action ? 8000 : 4000),
  })
}

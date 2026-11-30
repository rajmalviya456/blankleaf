import { createStore } from 'zustand'
import type { ImportPlan } from './backup'

/** What the dialog shows of a backup: what importing it would change, why it can't, or its lock. */
export interface ImportView {
  plan?: ImportPlan
  error?: string
  /** An encrypted backup waiting for its password. */
  encrypted?: string
}

interface ImportState {
  open: boolean
  fileName: string
  plan: ImportPlan | null
  error: string | null
  /** An encrypted backup waiting for its password. */
  encrypted: string | null
  /**
   * Counts the backups shown, so each one gets a fresh form (nothing ticked or typed), however
   * the last was closed: its own buttons, Escape, or Back on a phone.
   */
  shown: number
  /**
   * Backups picked or dropped together are offered one after another: these wait their turn.
   * What each would change is worked out as it comes, against the notes here then.
   */
  waiting: { fileName: string; view: () => ImportView }[]
  /** Where the one shown is among those offered together: backup `at` of `of`. */
  at: number
  of: number
  /** Show what's become of the backup shown (its password opened it, say). */
  show(p: { fileName: string } & ImportView): void
  /** Offer a backup: shown now, or once the ones offered before it are done with. */
  offer(fileName: string, view: () => ImportView): void
  /** Done with the backup shown, however it closed: the next one waiting is shown after it. */
  close(): void
}

/** State of the "Import backup" dialog. */
export const importStore = createStore<ImportState>()((set, get) => {
  const showing = (fileName: string, { plan, error, encrypted }: ImportView) => ({
    open: true,
    fileName,
    plan: plan ?? null,
    error: error ?? null,
    encrypted: encrypted ?? null,
    shown: get().shown + 1,
  })
  const showNext = () => {
    const [next, ...rest] = get().waiting
    if (next && !get().open)
      set({ ...showing(next.fileName, next.view()), waiting: rest, at: get().at + 1 })
  }
  return {
    open: false,
    fileName: '',
    plan: null,
    error: null,
    encrypted: null,
    shown: 0,
    waiting: [],
    at: 0,
    of: 0,
    show: ({ fileName, ...view }) => set(showing(fileName, view)),
    offer: (fileName, view) => {
      const { open, waiting, of } = get()
      if (open || waiting.length) set({ waiting: [...waiting, { fileName, view }], of: of + 1 })
      else set({ ...showing(fileName, view()), at: 1, of: 1 })
    },
    close: () => {
      if (!get().open) return
      set({ open: false, plan: null, error: null, encrypted: null })
      // A dialog of its own, once this one has gone: so on a phone, Back closes it too.
      if (get().waiting.length) setTimeout(showNext)
      else set({ at: 0, of: 0 })
    },
  }
})

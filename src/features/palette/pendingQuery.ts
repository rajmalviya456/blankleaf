import { getStore } from '../../store/store'

/**
 * Typing in the stand-in shown while the command palette's code loads (PaletteLoading). The text
 * goes straight into the palette's own (ui.paletteQuery), so the palette starts with every letter
 * however fast someone types. An Enter is kept here until the palette can run its top result.
 */
let submitted = false

/** A letter typed after Enter cancels that Enter. */
export function typeWhileLoading(q: string) {
  submitted = false
  getStore().getState().setUi({ paletteQuery: q })
}

/** Enter was pressed while loading: the palette runs its top result once it is ready. */
export function submitPendingQuery() {
  submitted = true
}

export function takePendingSubmit(): boolean {
  const s = submitted
  submitted = false
  return s
}

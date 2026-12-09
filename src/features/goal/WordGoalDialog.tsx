/** Set a word target for one note. A centred dialog on laptops, a bottom sheet on phones. */
import * as Dialog from '@radix-ui/react-dialog'
import { useMemo, useState, type SubmitEvent } from 'react'
import { useStore } from 'zustand'
import { cleanWordGoal } from '../../domain/wordGoal'
import { plural, textStats, WORD_COUNT_LIMIT } from '../../lib/textStats'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { goalStore } from './goalStore'

function Form({ noteId }: { noteId: string }) {
  const goal = useAppStore((s) => s.notes[noteId]?.wordGoal)
  const content = useAppStore((s) => s.notes[noteId]?.content ?? '')
  // Counted as the text changes, not at every change in the app; above the limit, not at all.
  const words = useMemo(
    () => (content.length > WORD_COUNT_LIMIT ? null : textStats(content).words),
    [content],
  )
  const [value, setValue] = useState(goal ? String(goal) : '')
  const close = () => goalStore.getState().close()
  const parsed = cleanWordGoal(Number(value))
  const invalid = value.trim() !== '' && parsed === undefined

  const save = (e: SubmitEvent) => {
    e.preventDefault()
    if (invalid) return
    getStore().getState().setWordGoal(noteId, parsed)
    close()
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3">
      <Dialog.Title className="text-sm font-medium text-fg">Word goal</Dialog.Title>
      <Dialog.Description className="text-ui-12.5 text-fg-muted">
        {words === null
          ? 'This note is too long to count its words.'
          : `This note has ${plural(words, 'word')} so far.`}
      </Dialog.Description>
      <div className="flex flex-col gap-1 text-ui-12.5 text-fg-muted">
        <label htmlFor="word-goal">Target words</label>
        <input
          id="word-goal"
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'word-goal-error' : undefined}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 rounded-md border border-border-field bg-bg px-2.5 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11 max-sm:text-ui-16"
          autoFocus
        />
        {invalid && (
          <span id="word-goal-error" className="text-danger">
            Enter a whole number from 1 to 1,000,000.
          </span>
        )}
      </div>
      <div className="flex justify-end gap-2">
        {goal !== undefined && (
          <button
            type="button"
            onClick={() => {
              getStore().getState().setWordGoal(noteId, undefined)
              close()
            }}
            className="mr-auto rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover max-sm:min-h-11"
          >
            Remove goal
          </button>
        )}
        <button
          type="button"
          onClick={close}
          className="rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover max-sm:min-h-11"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={invalid}
          className="rounded-md border border-transparent bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg disabled:opacity-40 max-sm:min-h-11"
        >
          Save
        </button>
      </div>
    </form>
  )
}

export function WordGoalDialog() {
  const noteId = useStore(goalStore, (s) => s.noteId)
  const exists = useAppStore((s) => !!(noteId && s.notes[noteId]))
  return (
    <Dialog.Root
      open={exists}
      onOpenChange={(o) => {
        if (!o) goalStore.getState().close()
      }}
    >
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface className="fixed left-1/2 top-[20vh] z-50 w-[min(360px,calc(100vw-32px))] -translate-x-1/2 rounded-lg border border-border bg-bg-elev p-4 shadow-xl">
          {noteId && <Form key={noteId} noteId={noteId} />}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

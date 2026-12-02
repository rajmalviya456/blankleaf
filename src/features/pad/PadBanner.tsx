/**
 * Above a guest's copy of a pad that ended (the owner closed it, it expired, or the guest left):
 * why the note is read-only, and a way to carry on with it as an ordinary note (spec §6.6).
 * The owner's own note stays an ordinary note after its pad ends, so it has none.
 */
import { getStore, useAppStore } from '../../store/store'
import { PAD_COPY_READ_ONLY } from './padCollab'

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' })

export function PadBanner({ noteId }: { noteId: string }) {
  const pad = useAppStore((s) => s.notes[noteId]?.pad)
  if (!pad || pad.role !== 'guest' || pad.state === 'live') return null
  const on = pad.endedAt ? ` on ${day(pad.endedAt)}` : ''
  const what =
    pad.state === 'left'
      ? `You left this pad${on}.`
      : pad.expired
        ? `This pad expired${on}.`
        : `Sharing ended by the owner${on}.`
  return (
    <section
      aria-label="Pad copy"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-bg-sunken px-4 py-1 text-ui-12.5 text-fg-muted"
    >
      <p className="min-w-0 flex-1 py-1">
        {what} This is your copy. {PAD_COPY_READ_ONLY}
      </p>
      {/* The copy is an ordinary note of the person's own (no pad), opened in a new tab. */}
      <button
        type="button"
        onClick={() => getStore().getState().duplicateNote(noteId)}
        className="min-h-11 shrink-0 rounded-md border border-border-field px-3 text-ui-13 text-fg hover:bg-bg-hover"
      >
        Duplicate as my note
      </button>
    </section>
  )
}

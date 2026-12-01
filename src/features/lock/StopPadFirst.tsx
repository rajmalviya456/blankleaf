/**
 * The Lock dialog for a live pad note (spec §5: locking a live pad first asks to stop sharing).
 * Others edit it with you, so it can't be locked while it's live: stop the pad (or, a guest,
 * leave it) first. Every way to lock a note opens the Lock dialog, so this covers them all.
 */
import * as Dialog from '@radix-ui/react-dialog'
import { LockKeyhole } from 'lucide-react'
import { displayTitle } from '../../domain/title'
import { useAppStore } from '../../store/store'
import { PAD_ACTION_LABELS, padStore } from '../pad/padStore'
import { lockStore } from './lockStore'

export function StopPadFirst({ noteId, mode }: { noteId: string; mode: 'stop' | 'leave' }) {
  const note = useAppStore((s) => s.notes[noteId])
  const close = () => lockStore.getState().close()
  const go = () => {
    close()
    padStore.getState().open(noteId, mode)
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <LockKeyhole size={16} className="shrink-0 text-fg-muted" />
        <div className="min-w-0">
          <Dialog.Title className="text-sm font-medium text-fg">Lock with password</Dialog.Title>
          {note && (
            <p dir="auto" className="truncate text-ui-12 text-fg-muted">
              {displayTitle(note)}
            </p>
          )}
        </div>
      </div>
      <Dialog.Description className="text-ui-12.5 leading-snug text-fg">
        <strong>
          {mode === 'stop' ? 'Stop the live pad first.' : 'Leave the live pad first.'}
        </strong>{' '}
        {mode === 'stop'
          ? 'Others are editing this note with you, so it can’t be locked while the pad is live.'
          : 'This is your copy of someone else’s live pad, so it can’t be locked while you’re in it.'}
      </Dialog.Description>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={close}
          className="rounded-md px-3 py-1.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover max-sm:min-h-11"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={go}
          autoFocus
          className="rounded-md bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg max-sm:min-h-11"
        >
          {PAD_ACTION_LABELS[mode]}
        </button>
      </div>
    </div>
  )
}

import { Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { getStore, useAppStore } from '../../store/store'
import { viewForNote } from '../editor/activeView'
import { hideSampleHint, openSample, sampleHintHidden } from './sample'

/** Below this many written notes someone is still new, and an empty page offers the sample. */
const NEW_VISITOR_NOTES = 3

/** "Try a sample note", on an empty page, for people who haven't written much yet. */
export function SampleHint({ noteId }: { noteId: string }) {
  const [hidden, setHidden] = useState(sampleHintHidden)
  const show = useAppStore((s) => {
    const note = s.notes[noteId]
    // A locked note's text is kept out of the store, not empty.
    if (hidden || note?.content !== '' || note.locked) return false
    // Only for an empty page: what's written elsewhere is counted then, not at each keystroke.
    let written = 0
    for (const id in s.notes) {
      const n = s.notes[id]
      if (n.deletedAt === null && (n.content || n.locked) && ++written >= NEW_VISITOR_NOTES)
        return false
    }
    return true
  })
  if (!show) return null
  return (
    <div className="absolute bottom-3 left-3 z-20 flex items-center max-sm:bottom-auto max-sm:left-auto max-sm:right-3 max-sm:top-2 rounded-full border border-border bg-bg-elev text-ui-12.5 text-fg-muted shadow-sm">
      <button
        type="button"
        onClick={() => openSample(getStore())}
        className="flex min-h-8 items-center gap-1.5 rounded-l-full py-1 pl-3 pr-2 hover:bg-bg-hover hover:text-fg max-sm:min-h-11"
      >
        <Sparkles size={13} aria-hidden />
        Try a sample note
      </button>
      <button
        type="button"
        aria-label="Don’t show the sample note offer again"
        title="Don’t show again"
        onClick={(e) => {
          // Gone with the keyboard focus on it: the cursor goes back into the note, not the page.
          const focusBack = e.currentTarget === document.activeElement
          hideSampleHint()
          setHidden(true)
          if (focusBack) viewForNote(noteId)?.focus()
        }}
        className="grid min-h-8 w-8 place-items-center rounded-r-full hover:bg-bg-hover hover:text-fg max-sm:min-h-11 max-sm:w-11"
      >
        <X size={13} />
      </button>
    </div>
  )
}

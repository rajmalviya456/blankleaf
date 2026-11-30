import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { languageMeta } from '../../domain/languages'
import { useAppStore } from '../../store/store'
import { viewForNote } from './activeView'
import { detectStore, type Detected } from './detectStore'
import { formatLabel } from './format'

/** How long "Detected Python" stays up when nobody touches it. */
const SHOW_MS = 10_000

/** "Detected Python · Undo": a wrong guess takes one click to fix. */
export function DetectChip({ noteId }: { noteId: string }) {
  const detected = useStore(detectStore, (s) => s.detected)
  const language = useAppStore((s) => s.notes[noteId]?.language)
  const current = !!detected && detected.noteId === noteId && detected.language === language
  return (
    // Always there, so screen readers announce the chip when it appears in it. Laptops show it
    // at the bottom left, clear of the toasts at the bottom right of the window (which would
    // cover it), and over the Readability panel there. Phones show it up top: there the line
    // being typed (after a paste, say) is at the bottom, above the toolbar.
    <div
      role="status"
      aria-label="Format detected"
      className="absolute bottom-3 left-3 z-20 max-sm:bottom-auto max-sm:left-auto max-sm:right-3 max-sm:top-2"
    >
      {current && <Chip key={detected.language} detected={detected} />}
    </div>
  )
}

function Chip({ detected }: { detected: Detected }) {
  const { noteId, language, before } = detected
  const box = useRef<HTMLDivElement>(null)
  // While the pointer or keyboard focus is on it (reaching for Undo), it stays; the full time
  // starts again once they leave (WCAG 2.2.1), as for toasts.
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const held = hover || focused
  useEffect(() => {
    if (held) return
    const t = setTimeout(() => detectStore.getState().clear(), SHOW_MS)
    return () => clearTimeout(t)
  }, [held])

  /** Gone with the keyboard focus on it, the cursor goes back into the note, not to the page. */
  const close = (undo: boolean) => {
    const focusBack = !!box.current?.contains(document.activeElement)
    if (undo) detectStore.getState().undo(detected)
    else detectStore.getState().clear()
    if (focusBack) viewForNote(noteId)?.focus()
  }

  return (
    <div
      ref={box}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false)
      }}
      className="flex items-center gap-1 rounded-full border border-border bg-bg-elev py-0.5 pl-3 pr-0.5 text-ui-12.5 text-fg-muted shadow-sm"
    >
      <span>
        Detected <span className="font-medium text-fg">{languageMeta(language).label}</span>
      </span>
      <button
        type="button"
        aria-label={`Undo: back to ${formatLabel('auto', before.mode)}`}
        onClick={() => close(true)}
        className="min-h-7 rounded-full px-2 text-accent hover:bg-bg-hover max-sm:min-h-11 max-sm:px-3"
      >
        Undo
      </button>
      <button
        type="button"
        aria-label="Close"
        onClick={() => close(false)}
        className="grid size-7 place-items-center rounded-full hover:bg-bg-hover hover:text-fg max-sm:size-11"
      >
        <X size={13} />
      </button>
    </div>
  )
}

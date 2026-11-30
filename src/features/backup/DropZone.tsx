import { FileDown } from 'lucide-react'
import { useEffect, useState } from 'react'
import { importFileList } from './backupActions'

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')

/** Fields typed into: a link or text dropped on one lands in it. */
const TYPED = /^(text|textarea|search|url|email|tel|password|number)$/

/** Whether a link or text dropped on `target` lands there: in a field, or in the note's text. */
function takesText(target: EventTarget | null): boolean {
  const el =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
    return TYPED.test(el.type) && !el.readOnly && !el.disabled
  // The nearest contenteditable decides: the note's text is; its widgets, and text that's only
  // shown (Compare, a shared note), aren't.
  const host = el?.closest('[contenteditable]')
  return !!host && host.getAttribute('contenteditable') !== 'false'
}

/**
 * Files held over the page bring a dragover every few hundred milliseconds, moving or not. None
 * for this long: they've gone, by a way that said nothing here.
 */
const QUIET_MS = 1000

/**
 * Drop files anywhere on the window to import them; shows an overlay while dragging. A link or
 * text dropped anywhere text doesn't go does nothing: the browser would open the link in place
 * of the app, and the note's undo history with it.
 */
export function DropZone() {
  const [active, setActive] = useState(false)

  useEffect(() => {
    // Where files were last dragged into. Leaving it without entering anywhere else (entering
    // comes first) leaves the window, though what was entered on the way may be gone: a toast
    // that timed out, a chip that closed.
    let inside: EventTarget | null = null
    let quiet: ReturnType<typeof setTimeout> | undefined
    const end = () => {
      clearTimeout(quiet)
      setActive(false)
    }
    // On dragenter and dragover.
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) {
        // Unless something under the pointer took it: no drop here at all.
        if (!e.defaultPrevented && !takesText(e.target)) {
          e.preventDefault()
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
        }
        return
      }
      e.preventDefault()
      if (e.type === 'dragenter') inside = e.target
      setActive(true)
      clearTimeout(quiet)
      quiet = setTimeout(end, QUIET_MS)
    }
    const leave = (e: DragEvent) => {
      if (e.target === inside) end()
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) {
        if (!takesText(e.target)) e.preventDefault()
        return
      }
      e.preventDefault()
      end()
      void importFileList(Array.from(e.dataTransfer?.files ?? []))
    }
    window.addEventListener('dragenter', over)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('dragend', end)
    return () => {
      clearTimeout(quiet)
      window.removeEventListener('dragenter', over)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragend', end)
    }
  }, [])

  if (!active) return null
  return (
    <div className="pointer-events-none fixed inset-3 z-[70] grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-bg/80 backdrop-blur-sm">
      <div className="flex flex-col items-center gap-2 text-fg">
        <FileDown size={28} className="text-accent" />
        <p className="text-sm font-medium">Drop to import</p>
        <p className="text-ui-12 text-fg-muted">
          Text files open as notes · Blankleaf backups can be merged
        </p>
      </div>
    </div>
  )
}

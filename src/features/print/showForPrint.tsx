/** The browser's own Print, once the print view's code is here (see browserPrint). */
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Note } from '../../domain/types'
import type { RichExtras } from '../editor/richContent'
import { PrintedNote } from './PrintView'

/** Formulas and diagrams as written: there's no time to draw them once printing has started. */
const AS_WRITTEN: RichExtras = { diagrams: new Map() }

/**
 * The note on the page at once, as the app's Print draws it: the browser prints the page as it
 * is when printing starts. Returns what takes it off again.
 */
export function showForPrint(note: Note): () => void {
  const host = document.createElement('div')
  host.id = 'print-root'
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<PrintedNote note={note} extras={AS_WRITTEN} />))
  return () => {
    root.unmount()
    host.remove()
  }
}

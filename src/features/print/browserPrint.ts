/**
 * The browser's own Print (its File menu, Ctrl+Shift+P, a phone's share sheet) prints the page as
 * it is the moment printing starts: the app, one screenful of it. So the note goes on the page
 * then, on its own as the app's Print shows it, and comes off afterwards. A locked note's text
 * never goes on paper.
 */
import { keptTitle } from '../../domain/locked'
import { documentTitle, titleLine } from '../../domain/title'
import type { Note } from '../../domain/types'
import { editingNote } from '../../store/selectors'
import { getStore } from '../../store/store'
import { toast } from '../../ui/toast'

export const LOCKED_PRINT_HINT = 'This note is locked. Remove the lock to print it.'

/**
 * The title printed above a note: one the person typed, whole. One the app made from the first
 * line would only repeat that line, cut short, and so would a typed one the note starts with.
 */
export function printedTitle(note: Note): string | null {
  const title = keptTitle(note)?.trim()
  if (!title) return null
  return titleLine(note)?.text.trim().toLowerCase() === title.toLowerCase() ? null : title
}

type Show = (note: Note) => () => void
let show: Show | undefined
let loading: Promise<Show> | undefined

/** The print view's code, fetched ahead: once printing starts, there's no waiting for it. */
export function loadPrintView(): Promise<Show> {
  loading ??= import('./showForPrint').then(
    (m) => (show = m.showForPrint),
    (e: unknown) => {
      // Tried again next time (offline, before it was saved for offline use).
      loading = undefined
      throw e
    },
  )
  return loading
}

/** The note's text alone, while the print view's code isn't here yet: every word, unformatted. */
function showText(note: Note): () => void {
  const root = document.createElement('div')
  root.id = 'print-root'
  const title = printedTitle(note)
  if (title)
    root.append(
      Object.assign(document.createElement('h1'), { className: 'print-title', textContent: title }),
    )
  root.append(
    Object.assign(document.createElement('pre'), {
      className: 'print-text',
      textContent: note.content,
    }),
  )
  document.body.append(root)
  return () => root.remove()
}

/** Takes off what printing put on the page. */
let takeOff: (() => void) | null = null

function done() {
  takeOff?.()
  takeOff = null
}

function beforePrint() {
  done()
  // The app's own Print: its view is on the page already.
  if (document.getElementById('print-root')) return
  const note = editingNote(getStore().getState())
  if (!note) return
  const html = document.documentElement
  if (note.locked) {
    // The print styles leave the whole page off paper.
    html.dataset.printLocked = ''
    takeOff = () => delete html.dataset.printLocked
    toast(LOCKED_PRINT_HINT)
    return
  }
  const remove = show ? show(note) : showText(note)
  const title = document.title
  // Browsers suggest the page title as the PDF's file name.
  document.title = documentTitle(note)
  takeOff = () => {
    remove()
    document.title = title
  }
  // Drawn as the app's Print draws it from next time on.
  if (!show) void loadPrintView().catch(() => undefined)
}

/** Watches for the browser's own Print. Returns what stops it. */
export function watchBrowserPrint(): () => void {
  window.addEventListener('beforeprint', beforePrint)
  window.addEventListener('afterprint', done)
  // Some phones never report "afterprint": the next tap in the app ends printing instead.
  window.addEventListener('pointerdown', done)
  // Fetched once the app has started: printing can't wait for it.
  const later = setTimeout(() => void loadPrintView().catch(() => undefined), 4000)
  return () => {
    clearTimeout(later)
    window.removeEventListener('beforeprint', beforePrint)
    window.removeEventListener('afterprint', done)
    window.removeEventListener('pointerdown', done)
    done()
  }
}

/**
 * Print or save as PDF: renders one note on its own, outside the app, and opens the browser's
 * print dialog (which also offers "Save as PDF"). Print styles live in index.css. The browser's
 * own Print shows the note the same way (see browserPrint).
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import { documentTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { useAppStore } from '../../store/store'
import { MarkdownPreview } from '../editor/MarkdownPreview'
import { prepareRichContent, type RichExtras } from '../editor/richContent'
import { printedTitle } from './browserPrint'
import { measureFormulas } from './fitFormulas'
import { printStore } from './printStore'

/** How long printing waits for pictures still loading, at most. */
const PICTURES_WAIT_MS = 3000

/** Once every picture in `root` has loaded or failed to, or PICTURES_WAIT_MS on. */
function picturesReady(root: HTMLElement | null): Promise<void> {
  const loading = [...(root?.querySelectorAll('img') ?? [])].filter((img) => !img.complete)
  if (!loading.length) return Promise.resolve()
  return new Promise((ready) => {
    const giveUp = setTimeout(ready, PICTURES_WAIT_MS)
    let left = loading.length
    const one = () => {
      if (--left > 0) return
      clearTimeout(giveUp)
      ready()
    }
    for (const img of loading) {
      img.addEventListener('load', one, { once: true })
      img.addEventListener('error', one, { once: true })
    }
  })
}

/** Opens the print dialog once the note is on the page, and tidies up afterwards. */
function PrintNow({ title, root }: { title: string; root: RefObject<HTMLDivElement | null> }) {
  useEffect(() => {
    const previous = document.title
    // Browsers suggest the page title as the PDF's file name.
    document.title = title
    const finish = () => printStore.getState().close()
    window.addEventListener('afterprint', finish)
    // Some phones never report "afterprint": the next tap in the app ends printing instead.
    window.addEventListener('pointerdown', finish)
    let alive = true
    let frame = 0
    // Pictures first, so none prints blank.
    void picturesReady(root.current).then(() => {
      if (!alive) return
      if (root.current) measureFormulas(root.current)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => window.print())
      })
    })
    return () => {
      alive = false
      cancelAnimationFrame(frame)
      window.removeEventListener('afterprint', finish)
      window.removeEventListener('pointerdown', finish)
      document.title = previous
    }
  }, [title, root])
  return null
}

/** The note as it goes on paper: a title of its own, if it has one, then its text. */
export function PrintedNote({ note, extras }: { note: Note; extras?: RichExtras }) {
  const title = printedTitle(note)
  return (
    <>
      {title && (
        <h1 dir="auto" className="print-title">
          {title}
        </h1>
      )}
      {note.mode === 'markdown' ? (
        <MarkdownPreview source={note.content} extras={extras} noteLinksAsText />
      ) : (
        <pre dir="auto" className="print-text">
          {note.content}
        </pre>
      )}
    </>
  )
}

export function PrintView() {
  const noteId = useStore(printStore, (s) => s.noteId)
  const note = useAppStore((s) => (noteId ? s.notes[noteId] : undefined))
  const markdown = note?.mode === 'markdown' ? note.content : null
  const root = useRef<HTMLDivElement>(null)
  // Math and diagrams are drawn first, so the printout never shows them half-finished.
  const [prepared, setPrepared] = useState<{ source: string; extras: RichExtras } | null>(null)
  useEffect(() => {
    if (markdown === null) return
    let alive = true
    void prepareRichContent(markdown).then(
      (extras) => alive && setPrepared({ source: markdown, extras }),
    )
    return () => {
      alive = false
    }
  }, [markdown])
  if (!note) return null
  const extras = prepared?.source === markdown ? prepared?.extras : undefined
  if (markdown !== null && !extras) return null
  return createPortal(
    <div id="print-root" ref={root}>
      <PrintedNote note={note} extras={extras} />
      <PrintNow title={documentTitle(note)} root={root} />
    </div>,
    document.body,
  )
}

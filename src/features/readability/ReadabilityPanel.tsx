import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { plural } from '../../lib/textStats'
import { useCalmValue } from '../../lib/useCalmValue'
import { useAppStore } from '../../store/store'
import { viewForNote } from '../editor/activeView'
import { useBackStackEntry } from '../phone/useBackStackEntry'
import { readabilityStore } from './readabilityStore'
import { loadScorer, SCORE_LIMIT, scorer } from './scorer'

/** How easy the open note is to read, updated as you write. */
export function ReadabilityPanel({ noteId }: { noteId: string }) {
  const openFor = useStore(readabilityStore, (s) => s.noteId)
  const highlight = useStore(readabilityStore, (s) => s.highlight)
  const content = useCalmValue(useAppStore((s) => s.notes[noteId]?.content ?? ''))
  const open = openFor === noteId
  // Scoring a note this long would hold up typing: it isn't.
  const tooLong = content.length > SCORE_LIMIT
  // The scoring downloads the first time it's needed; if it can't, opening again tries again.
  const [score, setScore] = useState(scorer)
  const [failed, setFailed] = useState(false)
  if (!open && failed) setFailed(false)
  useEffect(() => {
    if (!open || tooLong || score) return
    let alive = true
    void loadScorer().then(
      (m) => alive && setScore(m),
      () => alive && setFailed(true),
    )
    return () => {
      alive = false
    }
  }, [open, tooLong, score])
  const r = useMemo(
    () => (open && score && !tooLong ? score.readability(content) : null),
    [open, score, tooLong, content],
  )
  // On a phone, Back closes the panel, not the app.
  useBackStackEntry(open, () => readabilityStore.getState().close())
  const headline = tooLong
    ? 'This note is too long to score.'
    : !r
      ? 'Couldn’t load Readability — check your connection.'
      : !r.words
        ? 'Nothing to read yet'
        : r.english
          ? `Grade ${Math.round(r.grade)} · ${r.label}`
          : 'Grade: English text only'
  // Said once, a moment after the panel shows: screen readers read out what changes in a status
  // line, not the text it starts with. Focus stays in the note. (Not loading is an alert.) Once
  // the grade changes it goes, so it's never read out of date; '' is said and gone.
  const scored = open && (!!r || tooLong)
  const [said, setSaid] = useState<string | null>(null)
  if (said && said !== headline) setSaid('')
  useEffect(() => {
    if (!scored || said !== null) return
    const t = setTimeout(() => setSaid(headline), 100)
    return () => clearTimeout(t)
  }, [scored, said, headline])
  // Nothing to show for the moment the scoring takes to download.
  if (!open || (!r && !tooLong && !failed)) return null
  const perSentence = r?.sentences ? Math.round(r.words / r.sentences) : 0
  return (
    // On phones it sits under the note instead of over its last lines, so it never covers the
    // line being typed; at most half the height, so the note keeps room to write in.
    <section
      aria-label="Readability"
      className="absolute bottom-3 left-3 z-10 w-[min(300px,calc(100%-24px))] rounded-lg border border-border bg-bg-elev p-3 text-ui-12.5 text-fg-muted shadow-lg max-sm:static max-sm:mx-2 max-sm:mb-2 max-sm:max-h-[50%] max-sm:w-auto max-sm:shrink-0 max-sm:overflow-y-auto"
    >
      <div className="mb-2 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p role={r || tooLong ? undefined : 'alert'} className="text-ui-13 font-medium text-fg">
            {headline}
          </p>
          {tooLong && (
            <p>Readability works on notes of up to {SCORE_LIMIT.toLocaleString()} characters.</p>
          )}
          {r && r.words > 0 && r.english && <p>Reading ease {r.ease} / 100</p>}
        </div>
        <button
          type="button"
          aria-label="Close readability"
          onClick={(e) => {
            // Gone with the keyboard focus on it: back into the note, not to the page.
            const focusBack = e.currentTarget === document.activeElement
            readabilityStore.getState().close()
            if (focusBack) viewForNote(noteId)?.focus()
          }}
          className="grid size-6 place-items-center rounded hover:bg-bg-hover hover:text-fg max-sm:-mr-2 max-sm:-mt-2 max-sm:size-11"
        >
          <X size={13} />
        </button>
      </div>
      {r && r.words > 0 && (
        <>
          <p>
            {plural(r.words, 'word')} · {plural(r.sentences, 'sentence')} ·{' '}
            {plural(perSentence, 'word')} a sentence
          </p>
          <div className="mt-2 flex items-center gap-2">
            <span className="flex-1">
              {plural(r.longSentences.length, 'long sentence')}{' '}
              <span className="text-fg-faint">(over {score?.LONG_SENTENCE} words)</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={highlight}
              aria-label="Highlight long sentences"
              onClick={() => readabilityStore.getState().setHighlight(!highlight)}
              // Track and knob both have a 3:1 edge, so an off switch doesn't fade into the panel.
              // Bigger on phones, and it takes a tap 8px above or below it too.
              className="relative h-5 w-9 shrink-0 rounded-full border border-border-field bg-bg-hover transition-colors aria-checked:border-accent aria-checked:bg-accent max-sm:h-7 max-sm:w-12 max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:-inset-y-2"
            >
              <span
                aria-hidden
                className={`absolute top-px size-4 rounded-full border bg-white shadow transition-[left] max-sm:size-6 ${highlight ? 'left-[17px] border-white max-sm:left-[21px]' : 'left-px border-border-field'}`}
              />
            </button>
          </div>
          {r.overused.length > 0 && (
            <div className="mt-2">
              <p className="mb-1">Used a lot:</p>
              <ul className="flex flex-wrap gap-1">
                {r.overused.map((o) => (
                  <li key={o.word} className="rounded bg-bg-hover px-1.5 py-0.5 text-fg">
                    {o.word} ×{o.count.toLocaleString()}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <p role="status" className="sr-only">
        {said && `Readability: ${said}`}
      </p>
    </section>
  )
}

/** Add and remove a note's tags. A centred dialog on laptops, a bottom sheet on phones. */
import { composing } from '../../lib/ime'
import * as Dialog from '@radix-ui/react-dialog'
import { Plus, X } from 'lucide-react'
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from 'zustand'
import {
  addTag,
  normalizeTag,
  noteHasTag,
  sameTag,
  TAG_MAX_LENGTH,
  TAGS_PER_NOTE,
  tagCounts,
} from '../../domain/tags'
import { displayTitle } from '../../domain/title'
import { useIsTouch } from '../../lib/media'
import { liveNotesSorted } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { toast } from '../../ui/toast'
import { tagsStore } from './tagsStore'

const chip =
  'inline-flex items-center gap-1 rounded-full bg-accent-soft pl-2.5 text-ui-12.5 text-fg'

function TagsForm({ noteId }: { noteId: string }) {
  const note = useAppStore((s) => s.notes[noteId])
  const notes = useAppStore(useShallow(liveNotesSorted))
  // A finger needs 44px; a mouse pointer, much less.
  const touch = useIsTouch()
  const [draft, setDraft] = useState('')
  const tags = note?.tags ?? []
  const field = useRef<HTMLInputElement>(null)
  // The tag Backspace took off, said as focus stays in the field. Cleared as one is added, so
  // the same one taken off again is said again.
  const [removed, setRemoved] = useState('')
  const typed = useRef('')
  useEffect(() => {
    typed.current = draft
  }, [draft])

  // However the dialog closes (Done, Escape, the phone's Back), what was typed is kept.
  useEffect(
    () => () => {
      const s = getStore().getState()
      const current = s.notes[noteId]
      if (current && typed.current.trim())
        s.setNoteTags(noteId, addTag(current.tags ?? [], typed.current))
    },
    [noteId],
  )

  /** Adds what it can; says so when the note has no room left for some of them. */
  const addAll = (raws: string[]) => {
    const left = new Set<string>()
    const next = raws.reduce<string[]>((all, raw) => {
      const tag = normalizeTag(raw)
      if (tag && all.length >= TAGS_PER_NOTE && !all.some((t) => sameTag(t, tag)))
        left.add(tag.toLowerCase())
      return addTag(all, raw)
    }, tags)
    getStore().getState().setNoteTags(noteId, next)
    setRemoved('')
    if (left.size)
      toast(
        `A note can have ${TAGS_PER_NOTE} tags at most, so ${left.size} ${left.size === 1 ? 'wasn’t' : 'weren’t'} added.`,
        { tone: 'warn' },
      )
  }
  const add = (raw: string) => {
    addAll([raw])
    setDraft('')
  }
  // A comma ends a tag however it arrives: typed, pasted, or from a phone keyboard that sends
  // no comma keydown.
  const onType = (value: string) => {
    const parts = value.split(',')
    const rest = parts.pop() ?? ''
    if (parts.length) addAll(parts)
    setDraft(rest)
  }
  // A pasted list (text with a comma) is added whole, its last tag too. The field's length
  // limit is there for one tag being typed: it doesn't cut a list short.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text')
    if (!text.includes(',')) return
    e.preventDefault()
    const { value, selectionStart, selectionEnd } = e.currentTarget
    const from = selectionStart ?? value.length
    addAll((value.slice(0, from) + text + value.slice(selectionEnd ?? from)).split(','))
    setDraft('')
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing(e)) return
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      add(draft)
    } else if (e.key === 'Backspace' && !draft && tags.length) {
      // Held down, the key repeats: once the field is empty, it takes no tags off. A fresh
      // press takes off the last one.
      if (e.repeat) return
      getStore().getState().setNoteTags(noteId, tags.slice(0, -1))
      setRemoved(`Removed tag ${tags.at(-1)}`)
    }
  }
  /** Focus on a button that's about to go moves to `to` instead of being lost to the dialog. */
  const keepFocus = (from: HTMLElement, to: HTMLElement | null | undefined) => {
    if (from.contains(document.activeElement)) to?.focus()
  }
  const suggestions = note
    ? tagCounts(notes)
        .map((t) => t.tag)
        .filter((t) => !noteHasTag(note, t))
    : []

  return (
    <>
      <div>
        <Dialog.Title className="text-sm font-medium text-fg">Tags</Dialog.Title>
        {note && (
          <p dir="auto" className="truncate text-ui-12 text-fg-muted">
            {displayTitle(note)}
          </p>
        )}
      </div>
      {tags.length > 0 && (
        <ul aria-label="Tags on this note" className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li key={t} className={touch ? chip : `${chip} py-0.5 pr-1`}>
              <span dir="auto" className="max-w-56 truncate">
                {t}
              </span>
              <button
                type="button"
                aria-label={`Remove tag ${t}`}
                onClick={(e) => {
                  // On to the next tag's ×, else the one before, else the field.
                  const li = e.currentTarget.closest('li')
                  const to = (li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector(
                    'button',
                  )
                  getStore()
                    .getState()
                    .setNoteTags(
                      noteId,
                      tags.filter((x) => x !== t),
                    )
                  keepFocus(e.currentTarget, to ?? field.current)
                }}
                className={`grid place-items-center rounded-full text-fg-muted hover:bg-bg-hover hover:text-fg ${touch ? 'size-11' : 'size-5'}`}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={field}
        type="text"
        aria-label="Add a tag"
        dir="auto"
        placeholder="Add a tag, then press Enter"
        value={draft}
        maxLength={TAG_MAX_LENGTH + 2}
        enterKeyHint="done"
        // Typing goes here from the start, not to the first tag's ×, where Enter would remove it.
        autoFocus
        onChange={(e) => onType(e.target.value)}
        onPaste={onPaste}
        onKeyDown={onKeyDown}
        className="h-9 rounded-md border border-border-field bg-bg px-2.5 text-ui-13 text-fg outline-none placeholder:text-fg-faint focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11"
      />
      <p role="status" className="sr-only">
        {removed}
      </p>
      {suggestions.length > 0 && (
        <div>
          <p className="mb-1 text-ui-11.5 text-fg-muted">Your tags</p>
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {suggestions.map((t) => (
              <button
                key={t}
                type="button"
                aria-label={`Add tag ${t}`}
                onClick={(e) => {
                  add(t)
                  // Added, it leaves this list: back to the field, for the next tag.
                  keepFocus(e.currentTarget, field.current)
                }}
                className={`inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-ui-12.5 text-fg-muted hover:bg-bg-hover hover:text-fg ${touch ? 'min-h-11 min-w-11' : ''}`}
              >
                <Plus size={11} className="shrink-0" />
                <span dir="auto" className="truncate">
                  {t}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => tagsStore.getState().close()}
          className="rounded-md border border-transparent bg-accent px-3 py-1.5 text-ui-12.5 text-accent-fg max-sm:min-h-11 max-sm:px-5"
        >
          Done
        </button>
      </div>
    </>
  )
}

export function TagsDialog() {
  const noteId = useStore(tagsStore, (s) => s.noteId)
  const exists = useAppStore((s) => !!(noteId && s.notes[noteId]))
  return (
    <Dialog.Root
      open={exists}
      onOpenChange={(o) => {
        if (!o) tagsStore.getState().close()
      }}
    >
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby={undefined}
          className="fixed left-1/2 top-[18vh] z-50 flex w-[min(420px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-3 rounded-lg border border-border bg-bg-elev p-4 shadow-xl"
        >
          {noteId && <TagsForm key={noteId} noteId={noteId} />}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

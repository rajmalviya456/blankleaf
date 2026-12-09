import * as Dialog from '@radix-ui/react-dialog'
import { Check, Search } from 'lucide-react'
import { useState } from 'react'
import { LANGUAGE_GROUPS, LANGUAGES } from '../../domain/languages'
import { useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { chooseFormat } from '../editor/format'
import { phoneStore } from './phoneStore'

/** Pick the active note's format on a phone: searchable, grouped list. */
export function FormatSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const noteId = useAppStore((s) => s.session.activeTabId)
  const lang = useAppStore((s) => (noteId ? s.notes[noteId]?.language : undefined))
  const [query, setQuery] = useState('')
  // Each opening starts with no filter, however the last one closed (a pick, Back, a drag).
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setQuery('')
  }
  const q = query.trim().toLowerCase()
  const match = (label: string, ext: string) =>
    !q || label.toLowerCase().includes(q) || ext.toLowerCase().includes(q)
  const none = !match('Auto-detect', '') && !LANGUAGES.some((l) => match(l.label, l.ext))
  const pick = (value: string) => {
    if (noteId) void chooseFormat(noteId, value)
    phoneStore.getState().closeAll()
  }
  // The note's format is pressed, as the laptop picker checks it.
  const option = (value: string, label: string, ext?: string) => (
    <button
      key={value}
      type="button"
      aria-pressed={lang === value}
      onClick={() => pick(value)}
      className="grid h-12 w-full grid-cols-[22px_1fr_auto] items-center gap-2 rounded-lg px-3 text-left text-ui-15 text-fg active:bg-bg-hover"
    >
      <span className="text-accent">{lang === value && <Check size={16} />}</span>
      <span>{label}</span>
      {ext && <span className="font-mono text-ui-12 text-fg-faint">.{ext}</span>}
    </button>
  )

  return (
    <Dialog.Root open={open && !!noteId} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface aria-describedby={undefined} className="fixed left-1/2 top-[8vh] w-96 px-2">
          <Dialog.Title className="px-3 pb-1 text-ui-12 font-semibold uppercase tracking-wider text-fg-faint">
            Format
          </Dialog.Title>
          <label className="mx-1 mb-2 flex h-11 items-center gap-2 rounded-lg border border-border bg-bg px-3 focus-within:border-accent focus-within:shadow-[0_0_0_3px_var(--accent-soft)]">
            <Search size={16} className="text-fg-faint" />
            <input
              type="search"
              aria-label="Find a format"
              placeholder="Find a format"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-ui-16 text-fg outline-none placeholder:text-fg-faint"
            />
          </label>
          {/* Always there while the sheet is open, so screen readers hear when nothing matches. */}
          <p
            role="status"
            className={none ? 'px-3 py-6 text-center text-ui-14 text-fg-faint' : undefined}
          >
            {none && `No format matches “${query.trim()}”`}
          </p>
          {match('Auto-detect', '') && option('auto', 'Auto-detect')}
          {LANGUAGE_GROUPS.map((g) => {
            const items = LANGUAGES.filter((l) => l.group === g.id && match(l.label, l.ext))
            if (!items.length) return null
            return (
              <section key={g.id} aria-label={g.label}>
                <h3 className="px-3 pb-1 pt-3 text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
                  {g.label}
                </h3>
                {items.map((l) => option(l.id, l.label, l.ext))}
              </section>
            )
          })}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

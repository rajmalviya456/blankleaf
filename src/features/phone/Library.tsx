import * as Dialog from '@radix-ui/react-dialog'
import { ChevronLeft, Info, Settings as SettingsIcon, Share2, Sparkles, Users } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useOwnedPads } from '../pad/useOwnedPads'
import { useCountdown } from '../share/countdown'
import { useActiveShares } from '../share/useActiveShares'
import { NotesList } from '../sidebar/NotesList'
import { SearchPanel } from '../sidebar/SearchPanel'
import { TrashPanel } from '../sidebar/TrashPanel'
import { nextThemePref } from '../../lib/theme'
import { ThemeIcon } from '../../ui/ThemeIcon'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { phoneStore, usePhone, type LibrarySection } from './phoneStore'

const SECTIONS: { id: LibrarySection; label: string }[] = [
  { id: 'notes', label: 'Notes' },
  { id: 'search', label: 'Search' },
  { id: 'trash', label: 'Trash' },
]

function FooterRow({ icon, label, onClick }: { icon: ReactNode; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-ui-15 text-fg active:bg-bg-hover"
    >
      <span className="text-fg-muted">{icon}</span>
      {/* One line, in figures of one width: the sharing countdown doesn't wrap or shift. */}
      <span className="min-w-0 truncate tabular-nums">{label}</span>
    </button>
  )
}

function SharingRow() {
  const shares = useActiveShares()
  const pads = useOwnedPads()
  const { label } = useCountdown(shares[0]?.expiresAt ?? 0)
  if (!shares.length && !pads.length) return null
  const sharing = !shares.length
    ? null
    : shares.length === 1
      ? `Sharing 1 note · ${label} left`
      : `Sharing ${shares.length} notes · next ends in ${label}`
  const live = pads.length ? `${pads.length} live pad${pads.length === 1 ? '' : 's'}` : null
  const text = [sharing, live].filter(Boolean).join(' · ')
  return (
    <FooterRow
      icon={
        shares.length ? (
          <Share2 size={18} className="text-accent" />
        ) : (
          <Users size={18} className="text-accent" />
        )
      }
      label={text}
      onClick={() => phoneStore.getState().open('shares')}
    />
  )
}

/** Full-screen notes / search / trash on phones, with app links in the footer. */
export function Library({ open, onClose }: { open: boolean; onClose(): void }) {
  const section = usePhone((p) => p.librarySection)
  const theme = useAppStore((s) => s.settings.theme)
  const s = () => getStore().getState()
  /** Open an app dialog: close the Library first so Back returns to the note. */
  const dialog = (ui: Parameters<ReturnType<typeof s>['setUi']>[0]) => {
    phoneStore.getState().closeAll()
    s().setUi(ui)
  }
  const opened = () => phoneStore.getState().closeAll()
  // Each tab shows its section in the one panel below, named after the tab chosen.
  const tabs = useId()
  const panel = `${tabs}-panel`

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        {/* On a short screen (a phone on its side, 400% zoom) the list keeps a usable height
            and the whole Library scrolls instead, the app links below it. Closing it hands focus
            back to what opened it (the top bar's Library button), as other dialogs do. It ends
            above the on-screen keyboard, so search results don't run on behind it. */}
        <DialogSurface
          page
          aria-describedby={undefined}
          className="np-library fixed inset-x-0 top-0 bottom-[var(--kb,0px)] z-40 flex flex-col overflow-y-auto bg-bg-elev pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--kb,0px)))] pt-[env(safe-area-inset-top)] outline-none"
        >
          <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-1">
            <Dialog.Close
              aria-label="Close Library"
              className="grid size-11 place-items-center rounded-lg text-fg-muted active:bg-bg-hover"
            >
              <ChevronLeft size={22} />
            </Dialog.Close>
            <Dialog.Title className="flex-1 text-ui-15 font-semibold text-fg">Library</Dialog.Title>
          </header>
          <div
            role="tablist"
            aria-label="Library sections"
            className="mx-3 my-2 grid shrink-0 grid-cols-3 rounded-lg bg-bg-hover p-0.5"
          >
            {SECTIONS.map(({ id, label }) => (
              <button
                key={id}
                id={`${tabs}-${id}`}
                type="button"
                role="tab"
                aria-selected={section === id}
                aria-controls={panel}
                onClick={() => phoneStore.getState().setLibrarySection(id)}
                // The open section's edge, not only its slightly lighter fill, shows it (3:1).
                className="h-11 rounded-md text-ui-14 text-fg-muted aria-selected:bg-bg-elev aria-selected:font-medium aria-selected:text-fg aria-selected:shadow-sm aria-selected:ring-1 aria-selected:ring-border-field"
              >
                {label}
              </button>
            ))}
          </div>
          <div
            id={panel}
            role="tabpanel"
            aria-labelledby={`${tabs}-${section}`}
            className="np-library-panel flex min-h-0 flex-1 flex-col [@media(max-height:520px)]:min-h-[min(60dvh,24rem)]"
          >
            {section === 'notes' && <NotesList onOpened={opened} />}
            {section === 'search' && <SearchPanel onOpened={opened} />}
            {section === 'trash' && <TrashPanel onOpened={opened} />}
          </div>
          <nav aria-label="App" className="shrink-0 border-t border-border p-1">
            <SharingRow />
            <FooterRow
              icon={<SettingsIcon size={18} />}
              label="Settings"
              onClick={() => dialog({ settingsOpen: true })}
            />
            <FooterRow
              icon={<Sparkles size={18} />}
              label="What’s new"
              onClick={() => dialog({ whatsNewOpen: true })}
            />
            <FooterRow
              icon={<Info size={18} />}
              label="About"
              onClick={() => dialog({ aboutOpen: true })}
            />
            <FooterRow
              icon={<ThemeIcon pref={theme} size={18} />}
              label={`Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`}
              onClick={() => s().updateSettings({ theme: nextThemePref(theme) })}
            />
          </nav>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

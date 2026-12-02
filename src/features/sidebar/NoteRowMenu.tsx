import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  Download,
  ExternalLink,
  History,
  MoreHorizontal,
  Pin,
  PinOff,
  Share2,
  Tag,
  Trash2,
  Users,
} from 'lucide-react'
import { useRef } from 'react'
import type { Note } from '../../domain/types'
import { exportNote } from '../backup/backupActions'
import { tagsStore } from '../tags/tagsStore'
import { shareStore } from '../share/shareStore'
import { PAD_ACTION_LABELS, padActionFor, padStore } from '../pad/padStore'
import { historyStore } from '../history/historyStore'
import { useTapToOpen } from '../toolbar/toolbarStyles'
import { getStore } from '../../store/store'

/** A menu row; its text colour is added where it's used (normal or danger). */
const itemBase =
  'flex min-h-11 cursor-default select-none items-center gap-3 rounded-md px-3 text-ui-14 outline-none data-[highlighted]:bg-accent-soft'
const item = `${itemBase} text-fg`

/** ⋯ button (and long-press on the row) with a note's actions — for touch screens. */
export function NoteRowMenu({
  note,
  title,
  onOpen,
  onTrash,
  focusAfterTrash,
  open,
  onOpenChange,
}: {
  note: Note
  title: string
  onOpen(): void
  onTrash(): void
  /** What takes focus once Move to Trash closes the menu: the ⋯ button goes with its row. */
  focusAfterTrash(): HTMLElement | null
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const afterTrash = useRef<HTMLElement | null>(null)
  const padAction = padActionFor(note)
  // A finger opens it on a tap, so a scroll that starts on ⋯ just scrolls the list. On a phone,
  // Back closes the menu, not the Library under it, as Escape does.
  const { trigger } = useTapToOpen({ open, onOpenChange })
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <DropdownMenu.Trigger
        {...trigger}
        aria-label={`Actions for ${title}`}
        className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-fg-muted active:bg-bg-hover"
      >
        <MoreHorizontal size={18} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          onCloseAutoFocus={(e) => {
            const target = afterTrash.current
            afterTrash.current = null
            if (!target) return
            e.preventDefault()
            target.focus()
          }}
          // Fits the space it has and scrolls (a top row's, on a phone held sideways).
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-52 overflow-y-auto rounded-lg border border-border bg-bg-elev p-1 shadow-xl"
        >
          <DropdownMenu.Item className={item} onSelect={onOpen}>
            <ExternalLink size={16} aria-hidden /> Open
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className={item}
            onSelect={() => getStore().getState().togglePin(note.id)}
          >
            {note.pinned ? <PinOff size={16} aria-hidden /> : <Pin size={16} aria-hidden />}
            {note.pinned ? 'Unpin' : 'Pin'}
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => tagsStore.getState().open(note.id)}>
            <Tag size={16} aria-hidden /> Tags…
          </DropdownMenu.Item>
          {!note.locked && (
            <>
              <DropdownMenu.Item
                className={item}
                onSelect={() => shareStore.getState().open(note.id)}
              >
                <Share2 size={16} aria-hidden /> Share via link…
              </DropdownMenu.Item>
              {padAction && (
                <DropdownMenu.Item
                  className={item}
                  onSelect={() => padStore.getState().open(note.id, padAction)}
                >
                  <Users size={16} aria-hidden /> {PAD_ACTION_LABELS[padAction]}
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item className={item} onSelect={() => exportNote(note.id)}>
                <Download size={16} aria-hidden /> Download
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className={item}
                onSelect={() => historyStore.getState().open(note.id)}
              >
                <History size={16} aria-hidden /> Version history…
              </DropdownMenu.Item>
            </>
          )}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            className={`${itemBase} text-danger`}
            onSelect={() => {
              afterTrash.current = focusAfterTrash()
              onTrash()
            }}
          >
            <Trash2 size={16} aria-hidden /> Move to Trash
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

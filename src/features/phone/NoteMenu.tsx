import { openSearchPanel } from '@codemirror/search'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ChevronRight,
  Command,
  Copy,
  CopyPlus,
  FileCode,
  FileText,
  Globe,
  Download,
  History,
  LockKeyhole,
  Maximize2,
  Minus,
  Pencil,
  Pin,
  Printer,
  PinOff,
  Plus,
  Search,
  Share2,
  Tag,
  Target,
  Trash2,
  BookOpenCheck,
  GitCompare,
  type LucideIcon,
  Link2,
  Users,
} from 'lucide-react'
import { useDeferredValue, useEffect, useRef, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { editorFontStack, PHONE_FONT_MAX, PHONE_FONT_MIN } from '../../domain/defaults'
import { offeredEditorFonts } from '../../lib/roundedFont'
import { useNoteFont } from '../editor/useNoteFont'
import { useNoteFontSize } from '../editor/useNoteFontSize'
import {
  lineColAt,
  plural,
  readingMinutes,
  selectionLabel,
  selectionStats,
  textStats,
  WORD_COUNT_LIMIT,
} from '../../lib/textStats'
import { displayTitle } from '../../domain/title'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { toast } from '../../ui/toast'
import { exportNote } from '../backup/actions'
import { exportNoteAs } from '../export/exportNote'
import { getActiveView, useActiveView, viewForNote } from '../editor/activeView'
import { useSelectedRanges } from '../editor/selectedRanges'
import { formatLabel } from '../editor/format'
import { compareStore } from '../compare/compareStore'
import { readabilityStore } from '../readability/readabilityStore'
import { historyStore } from '../history/historyStore'
import { printStore } from '../print/printStore'
import { tagsStore } from '../tags/tagsStore'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { goalStore } from '../goal/goalStore'
import { lockStore, unlockedStore } from '../lock/lockStore'
import { useLinkedFrom } from '../links/useLinkedFrom'
import { shareStore } from '../share/shareStore'
import { PAD_ACTION_LABELS, padActionFor, padStore } from '../pad/padStore'
import { phoneStore } from './phoneStore'

/** A menu row; its text colour is added where it's used (normal or danger). */
const rowBase =
  'flex h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-ui-15 active:bg-bg-hover disabled:opacity-40'
const row = `${rowBase} text-fg`

function Action({
  icon: Icon,
  label,
  onSelect,
  danger,
  trailing,
  keepOpen,
}: {
  icon: LucideIcon
  label: string
  onSelect(): void
  danger?: boolean
  trailing?: ReactNode
  keepOpen?: boolean
}) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!keepOpen) phoneStore.getState().closeAll()
        onSelect()
      }}
      className={danger ? `${rowBase} text-danger` : row}
    >
      <Icon size={18} className="shrink-0 opacity-80" aria-hidden />
      <span dir="auto" className="min-w-0 flex-1 truncate">
        {label}
      </span>
      {trailing}
    </button>
  )
}

const Group = ({ children }: { children: ReactNode }) => (
  <div className="border-b border-border py-1 last:border-b-0">{children}</div>
)

function SwitchRow({ label, on, onToggle }: { label: string; on: boolean; onToggle(): void }) {
  return (
    <label className={row + ' justify-between'}>
      <span className="pl-[30px]">{label}</span>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={on}
        onClick={onToggle}
        // Track and knob both have a 3:1 edge, so an off switch doesn't fade into the menu.
        className="relative h-7 w-12 rounded-full border border-border-field bg-bg-hover transition-colors aria-checked:border-accent aria-checked:bg-accent"
      >
        <span
          aria-hidden
          className={[
            'absolute top-px size-6 rounded-full border bg-white shadow transition-[left]',
            on ? 'left-[21px] border-white' : 'left-px border-border-field',
          ].join(' ')}
        />
      </button>
    </label>
  )
}

function Stats({ noteId }: { noteId: string }) {
  const locked = useAppStore((s) => s.notes[noteId]?.locked ?? false)
  const content = useDeferredValue(useAppStore((s) => s.notes[noteId]?.content ?? ''))
  const head = useAppStore((s) => s.session.perTab[noteId]?.head ?? 0)
  const ranges = useSelectedRanges(noteId)
  // A locked note's text is only in its editor, while it's unlocked: the counts come from there,
  // and while it's locked there are none (as in the laptop status bar).
  const unlocked = useStore(unlockedStore, (s) => (s.counts?.noteId === noteId ? s.counts : null))
  const counts = locked
    ? unlocked && { ...unlocked, big: false }
    : plainCounts(content, ranges, head)
  if (!counts) return null
  const { line, col, words, chars, selected, big } = counts
  return (
    <p className="px-3 pb-1 pt-2 text-ui-12 tabular-nums text-fg-faint">
      Ln {line}, Col {col}
      {big ? '' : ` · ${plural(words, 'word')}`} · {plural(chars, 'char')}
      {!big && words > 0 && ` · ${readingMinutes(words).toLocaleString()} min read`}
      {selected && <span className="block text-fg-muted">{selectionLabel(selected)}</span>}
    </p>
  )
}

function plainCounts(
  content: string,
  ranges: readonly (readonly [number, number])[],
  head: number,
) {
  const big = content.length > WORD_COUNT_LIMIT
  return {
    ...lineColAt(content, head),
    ...(big ? { words: 0, chars: content.length } : textStats(content)),
    selected: selectionStats(content, ranges),
    big,
  }
}

/** ⋯ on phones: the active note's format, size and actions, plus line/word counts. */
/** The notes linking to this one, each a tap away. */
function LinkedFromGroup({ noteId }: { noteId: string }) {
  const from = useLinkedFrom(noteId)
  if (!from.length) return null
  return (
    <Group>
      <p className="px-3 pt-1 text-ui-12 text-fg-faint">Linked from</p>
      {from.map((n) => (
        <Action
          key={n.id}
          icon={Link2}
          label={displayTitle(n)}
          onSelect={() => getStore().getState().openNote(n.id)}
        />
      ))}
    </Group>
  )
}

export function NoteMenu({ open, onClose }: { open: boolean; onClose(): void }) {
  const noteId = useAppStore((s) => s.session.activeTabId)
  const note = useAppStore((s) => (noteId ? s.notes[noteId] : undefined))
  const padAction = padActionFor(note)
  const size = useNoteFontSize(noteId)
  const s = () => getStore().getState()
  const setSize = (n: number) => noteId && s().setNoteFontSize(noteId, n, true)
  const font = useNoteFont(noteId)
  const spellcheck = useAppStore((st) => st.settings.spellcheck)
  const liveMarkdown = useAppStore((st) => st.settings.liveMarkdown)
  /** Runs once the menu has closed, in place of handing focus back to where it was. */
  const afterClose = useRef<(() => void) | null>(null)
  /** Find and replace chosen in Preview: the note to open Find in when its editor is back. */
  const findOnEdit = useRef<string | null>(null)
  const activeView = useActiveView()
  useEffect(() => {
    const id = findOnEdit.current
    if (!activeView || !id || viewForNote(id) !== activeView) return
    findOnEdit.current = null
    openSearchPanel(activeView)
  }, [activeView])

  return (
    <Dialog.Root open={open && !!note} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby={undefined}
          className="fixed left-1/2 top-[8vh] w-96 px-2"
          onCloseAutoFocus={(e) => {
            const run = afterClose.current
            afterClose.current = null
            if (!run) return
            e.preventDefault()
            run()
          }}
        >
          <Dialog.Title className="sr-only">Note menu</Dialog.Title>
          {note && noteId && (
            <>
              <Group>
                <Action
                  icon={FileCode}
                  label={`Format: ${formatLabel(note.language, note.mode)}`}
                  trailing={<ChevronRight size={17} className="text-fg-faint" aria-hidden />}
                  keepOpen
                  onSelect={() => phoneStore.getState().open('format')}
                />
                <SwitchRow
                  label="Wrap long lines"
                  on={note.wrap}
                  onToggle={() => s().toggleWrap(noteId)}
                />
                <SwitchRow
                  label="Spell check"
                  on={spellcheck}
                  onToggle={() => s().toggleSpellcheck()}
                />
                {note.mode === 'markdown' && (
                  <SwitchRow
                    label="Live Markdown"
                    on={liveMarkdown}
                    onToggle={() => s().updateSettings({ liveMarkdown: !liveMarkdown })}
                  />
                )}
              </Group>
              <Group>
                <div className={row + ' justify-between'}>
                  <span className="pl-[30px]">Text size</span>
                  <span className="flex items-center gap-1">
                    {/* Off at the limit but still focusable (aria-disabled), so pressing one
                        there keeps keyboard focus; only the icon fades, not the focus ring. */}
                    <button
                      type="button"
                      aria-label="Smaller text"
                      aria-disabled={size <= PHONE_FONT_MIN || undefined}
                      onClick={() => size > PHONE_FONT_MIN && setSize(size - 1)}
                      className="grid size-11 place-items-center rounded-lg text-fg-muted active:bg-bg-hover aria-disabled:active:bg-transparent aria-disabled:[&>svg]:opacity-35"
                    >
                      <Minus size={17} />
                    </button>
                    <span className="w-8 text-center tabular-nums">{size}</span>
                    <button
                      type="button"
                      aria-label="Larger text"
                      aria-disabled={size >= PHONE_FONT_MAX || undefined}
                      onClick={() => size < PHONE_FONT_MAX && setSize(size + 1)}
                      className="grid size-11 place-items-center rounded-lg text-fg-muted active:bg-bg-hover aria-disabled:active:bg-transparent aria-disabled:[&>svg]:opacity-35"
                    >
                      <Plus size={17} />
                    </button>
                  </span>
                </div>
                <div className={row + ' justify-between'}>
                  <span className="pl-[30px]">Font</span>
                  <span role="radiogroup" aria-label="Font" className="flex items-center gap-0.5">
                    {offeredEditorFonts(font).map((f) => (
                      <button
                        key={f.value}
                        type="button"
                        role="radio"
                        aria-checked={font === f.value}
                        onClick={() => s().setNoteFont(noteId, f.value)}
                        style={{ fontFamily: editorFontStack(f.value) }}
                        className="h-11 rounded-lg px-2 text-ui-14 text-fg-muted active:bg-bg-hover aria-checked:bg-bg-sunken aria-checked:text-fg aria-checked:ring-1 aria-checked:ring-border-field"
                      >
                        {f.value === 'mono' ? 'Mono' : f.value === 'rounded' ? 'Round' : f.label}
                      </button>
                    ))}
                  </span>
                </div>
                {!note.locked && (
                  <Action
                    icon={Search}
                    label="Find and replace"
                    onSelect={() => {
                      const view = getActiveView()
                      if (!view) {
                        // Preview has no editor: back to Edit, and Find opens once it's there.
                        findOnEdit.current = noteId
                        phoneStore.getState().setPreview(noteId, false)
                        return
                      }
                      openSearchPanel(view)
                      // The closing menu hands focus back to the note: return it to the Find box.
                      afterClose.current = () => openSearchPanel(view)
                    }}
                  />
                )}
              </Group>
              <Group>
                {!note.locked && (
                  <Action
                    icon={Target}
                    label={
                      note.wordGoal
                        ? `Word goal: ${note.wordGoal.toLocaleString()}`
                        : 'Set word goal…'
                    }
                    onSelect={() => goalStore.getState().open(noteId)}
                  />
                )}
                <Action
                  icon={Tag}
                  label="Tags…"
                  onSelect={() => tagsStore.getState().open(noteId)}
                />
                {!note.locked && (
                  <>
                    <Action
                      icon={Share2}
                      label="Share via link…"
                      onSelect={() => shareStore.getState().open(noteId)}
                    />
                    {padAction && (
                      <Action
                        icon={Users}
                        label={PAD_ACTION_LABELS[padAction]}
                        onSelect={() => padStore.getState().open(noteId, padAction)}
                      />
                    )}
                    <Action
                      icon={Copy}
                      label="Copy all text"
                      onSelect={() =>
                        void navigator.clipboard
                          ?.writeText(note.content)
                          .then(() => toast('Copied note text'))
                          .catch(() =>
                            toast('Couldn’t copy — your browser blocked clipboard access.', {
                              tone: 'warn',
                            }),
                          )
                      }
                    />
                    <Action icon={Download} label="Download" onSelect={() => exportNote(noteId)} />
                    <Action
                      icon={Globe}
                      label="Download as web page (.html)"
                      onSelect={() => void exportNoteAs(noteId, 'html')}
                    />
                    <Action
                      icon={FileText}
                      label="Download as Word (.docx)"
                      onSelect={() => void exportNoteAs(noteId, 'docx')}
                    />
                    <Action
                      icon={Printer}
                      label="Print or save as PDF…"
                      onSelect={() => printStore.getState().open(noteId)}
                    />
                    <Action
                      icon={History}
                      label="Version history…"
                      onSelect={() => historyStore.getState().open(noteId)}
                    />
                    <Action
                      icon={BookOpenCheck}
                      label="Readability"
                      onSelect={() => readabilityStore.getState().open(noteId)}
                    />
                    <Action
                      icon={GitCompare}
                      label="Compare with…"
                      onSelect={() => compareStore.getState().open(noteId)}
                    />
                    <Action
                      icon={CopyPlus}
                      label="Duplicate"
                      onSelect={() => s().duplicateNote(noteId)}
                    />
                    <Action
                      icon={LockKeyhole}
                      label="Lock with password…"
                      onSelect={() => lockStore.getState().open(noteId)}
                    />
                  </>
                )}
                <Action
                  icon={note.pinned ? PinOff : Pin}
                  label={note.pinned ? 'Unpin' : 'Pin'}
                  onSelect={() => s().togglePin(noteId)}
                />
                <Action
                  icon={Pencil}
                  label="Rename"
                  onSelect={() => {
                    s().setUi({ renamingId: noteId })
                    phoneStore.getState().open('tabs')
                  }}
                />
              </Group>
              <LinkedFromGroup noteId={noteId} />
              <Group>
                <Action icon={Maximize2} label="Zen mode" onSelect={() => s().toggleZen()} />
                <Action
                  icon={Command}
                  label="Commands…"
                  onSelect={() => s().setUi({ paletteOpen: true, paletteMode: 'commands' })}
                />
              </Group>
              <Group>
                <Action
                  icon={Trash2}
                  label="Move to Trash"
                  danger
                  onSelect={() => trashWithUndo(noteId)}
                />
              </Group>
              <Stats noteId={noteId} />
            </>
          )}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { SaveAnnouncer } from '../../ui/SaveAnnouncer'
import { AlertTriangle, Check, History, Loader, Share2, MoreHorizontal } from 'lucide-react'
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { useIsTouch } from '../../lib/media'
import { useCalmValue } from '../../lib/useCalmValue'
import type { Note } from '../../domain/types'
import { unlockedStore } from '../../features/lock/lockStore'
import { tagsStore } from '../../features/tags/tagsStore'
import {
  lineColAt,
  plural,
  readingMinutes,
  selectionLabel,
  selectionStats,
  textStats,
  WORD_COUNT_LIMIT,
} from '../../lib/textStats'
import { goalStore } from '../../features/goal/goalStore'
import { editingNote } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { FormatPicker } from '../../features/editor/FormatPicker'
import { useSelectedRanges } from '../../features/editor/selectedRanges'
import { onRadioKey } from '../../features/settings/radioKeys'
import { LinkedFromMenu } from '../../features/links/LinkedFrom'
import { shareStore } from '../../features/share/shareStore'
import { historyStore } from '../../features/history/historyStore'
import { SharesIndicator } from '../../features/share/SharesIndicator'
import { PadStatusLoader } from '../../features/pad/PadUiLoader'
import { isLargeDoc } from '../../domain/languages'
import { toastUntilSaved } from '../../ui/toast'
import { item as menuItem } from '../../features/toolbar/toolbarStyles'

/** A named set of status bar items: screen readers announce the name, and it lays out as one. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 items-center gap-2.5">
      {children}
    </div>
  )
}

/** Hairline between groups, on wide screens; narrower bars need the room. */
function Divider({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`h-3 w-px shrink-0 bg-border max-lg:hidden ${className}`} />
}

/** The bar's buttons on touch screens: 44px, as fingers need (as in the notes list). */
const TAP = 'min-h-11 min-w-11'
const tap = (touch: boolean) => (touch ? TAP : '')

/**
 * The save state, shown; screen readers hear only problems (SaveAnnouncer), since saving
 * happens after every pause in typing and the rest of the bar changes on every keystroke.
 */
function SaveState() {
  return (
    <>
      <SaveStateText />
      <SaveAnnouncer />
    </>
  )
}

function SaveStateText() {
  const status = useAppStore((s) => s.ui.saveStatus)
  const error = useAppStore((s) => s.ui.saveError)
  const touch = useIsTouch()
  if (status === 'saving')
    return (
      <span className="flex min-w-[5.5em] items-center gap-1">
        <Loader size={11} className="animate-spin" />
        Saving…
      </span>
    )
  // Pressed to see why, as on phones: a hover title alone leaves out keyboards and touch.
  // Pressed again, the same toast says it again.
  if (status === 'error')
    return (
      <button
        type="button"
        title={error ?? undefined}
        onClick={() =>
          toastUntilSaved('not-saved', error ?? 'Your latest changes couldn’t be saved.', {
            tone: 'error',
          })
        }
        className={`flex items-center justify-center gap-1 rounded px-1.5 py-0.5 text-danger hover:bg-bg-hover ${tap(touch)}`}
      >
        <AlertTriangle size={11} aria-hidden />
        Not saved
      </button>
    )
  return (
    <span className="flex min-w-[5.5em] items-center gap-1">
      <Check size={11} className="text-ok" />
      Saved
    </span>
  )
}

function PreviewSwitch({ noteId }: { noteId: string }) {
  const view = useAppStore((s) => s.session.perTab[noteId]?.previewMode ?? 'edit')
  const touch = useIsTouch()
  const options = [
    { value: 'edit', label: 'Edit' },
    { value: 'split', label: 'Split' },
    { value: 'preview', label: 'Preview' },
  ] as const
  // A radio group, as in Settings: one Tab stop (the view chosen), and the arrow keys move and
  // choose. The focus stays here as the note's view changes.
  const chosen = Math.max(
    0,
    options.findIndex((o) => o.value === view),
  )
  const choose = (to: number) =>
    getStore().getState().setViewState(noteId, { previewMode: options[to].value })
  return (
    <div role="radiogroup" aria-label="View" className="flex rounded-md bg-bg-hover p-px">
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={view === o.value}
          tabIndex={i === chosen ? 0 : -1}
          onClick={() => choose(i)}
          onKeyDown={(e) => onRadioKey(e, i, options.length, choose)}
          className={[
            'rounded px-1.5 leading-[18px]',
            tap(touch),
            // The chosen view's edge, not only its slightly lighter fill, shows it (3:1).
            view === o.value
              ? 'bg-bg font-medium text-fg shadow-sm ring-1 ring-border-field'
              : 'hover:text-fg',
          ].join(' ')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function GoalButton({ note, words }: { note: Note; words: number }) {
  const touch = useIsTouch()
  const goal = note.wordGoal
  const reached = goal !== undefined && words >= goal
  return (
    <>
      <button
        type="button"
        aria-label={
          goal === undefined
            ? 'Set a word goal'
            : `Word goal: ${words.toLocaleString()} of ${plural(goal, 'word')}${reached ? ', reached' : ''}`
        }
        title="Word goal for this note"
        onClick={() => goalStore.getState().open(note.id)}
        className={[
          'rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg max-md:hidden',
          tap(touch),
          reached ? 'font-medium text-accent' : '',
        ].join(' ')}
      >
        {goal === undefined
          ? 'Goal'
          : `${words.toLocaleString()} / ${goal.toLocaleString()}${reached ? ' ✓' : ''}`}
      </button>
      <GoalAnnouncer noteId={note.id} goal={goal} reached={reached} />
    </>
  )
}

/**
 * Tells screen readers once that the goal is reached, as the word that reaches it is typed: not
 * at each word after it, nor for a note opened (or a goal set) already past it. It's said again
 * only once the count has dropped below the goal and reached it again.
 */
function GoalAnnouncer({
  noteId,
  goal,
  reached,
}: {
  noteId: string
  goal: number | undefined
  reached: boolean
}) {
  const [seen, setSeen] = useState({ noteId, goal, reached })
  const [text, setText] = useState('')
  // React's way to follow a change between renders: adjust state while rendering.
  if (noteId !== seen.noteId || goal !== seen.goal || reached !== seen.reached) {
    setSeen({ noteId, goal, reached })
    const crossed = noteId === seen.noteId && goal === seen.goal && reached
    setText(crossed ? 'Word goal reached' : '')
  }
  return (
    <span role="status" aria-label="Word goal" className="sr-only">
      {text}
    </span>
  )
}

/** The tick beside a setting that's on, as in the toolbar's menus (room kept when it's off). */
const Tick = () => (
  <span className="w-3.5 shrink-0">
    <DropdownMenu.ItemIndicator>
      <Check size={13} />
    </DropdownMenu.ItemIndicator>
  </span>
)

/** On narrower windows the settings that don't fit in the bar live here (shown below 1280px). */
function MoreSettings({
  note,
  position,
}: {
  note: Note
  /** Where the cursor is, if it can be told (not while a note is locked). */
  position: { line: number; col: number } | null
}) {
  const s = () => getStore().getState()
  const spellcheck = useAppStore((st) => st.settings.spellcheck)
  const liveMarkdown = useAppStore((st) => st.settings.liveMarkdown)
  const touch = useIsTouch()
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        aria-label="More note settings"
        title="More note settings"
        className={`grid place-items-center rounded hover:bg-bg-hover hover:text-fg xl:hidden ${touch ? 'size-11' : 'h-5 w-6'}`}
      >
        <MoreHorizontal size={13} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={4}
          // Fits the space above the status bar and scrolls (a zoomed-in screen is short).
          className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-48 overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          {position && (
            <DropdownMenu.Label className="px-2 py-1 text-ui-11 text-fg-faint md:hidden">
              Ln {position.line}, Col {position.col}
            </DropdownMenu.Label>
          )}
          <DropdownMenu.CheckboxItem
            checked={note.wrap}
            onCheckedChange={() => s().toggleWrap(note.id)}
            className={menuItem}
          >
            <Tick />
            Wrap long lines
          </DropdownMenu.CheckboxItem>
          <DropdownMenu.CheckboxItem
            checked={spellcheck}
            onCheckedChange={() => s().toggleSpellcheck()}
            className={menuItem}
          >
            <Tick />
            Spell check
          </DropdownMenu.CheckboxItem>
          {note.mode === 'markdown' && (
            <DropdownMenu.CheckboxItem
              checked={liveMarkdown}
              onCheckedChange={() => s().updateSettings({ liveMarkdown: !liveMarkdown })}
              className={menuItem}
            >
              <Tick />
              Live Markdown
            </DropdownMenu.CheckboxItem>
          )}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            onSelect={() => tagsStore.getState().open(note.id)}
            className={menuItem}
          >
            <span className="w-3.5 shrink-0" />
            Tags…
          </DropdownMenu.Item>
          {!note.locked && (
            <DropdownMenu.Item
              onSelect={() => goalStore.getState().open(note.id)}
              className={menuItem}
            >
              <span className="w-3.5 shrink-0" />
              Word goal…
            </DropdownMenu.Item>
          )}
          {!note.locked && (
            <DropdownMenu.Item
              onSelect={() => historyStore.getState().open(note.id)}
              className={menuItem}
            >
              <span className="w-3.5 shrink-0" />
              Version history…
            </DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function NoteInfo({ note }: { note: Note }) {
  const touch = useIsTouch()
  const spellcheck = useAppStore((s) => s.settings.spellcheck)
  const liveMarkdown = useAppStore((s) => s.settings.liveMarkdown)
  const head = useAppStore((s) => s.session.perTab[note.id]?.head ?? 0)
  const ranges = useSelectedRanges(note.id)
  const content = useDeferredValue(note.content)
  // Counted again only when the text or the selection changes, not each time the bar redraws.
  const selected = useMemo(() => selectionStats(content, ranges), [content, ranges])
  const { line, col } = lineColAt(content, head)
  // Counting every word of a big note on each keystroke slows typing: count when typing pauses.
  const calm = useCalmValue(note.content)
  const big = calm.length > WORD_COUNT_LIMIT
  const { words, chars } = useMemo(
    () => (big ? { words: 0, chars: calm.length } : textStats(calm)),
    [calm, big],
  )
  // A locked note's text is only in its editor, while it's unlocked: the counts come from there,
  // and while it's locked there are none.
  const unlocked = useStore(unlockedStore, (s) => (s.counts?.noteId === note.id ? s.counts : null))
  const counts = note.locked
    ? unlocked && { ...unlocked, big: false }
    : { line, col, words, chars, selected, big }
  return (
    <>
      <Group label="Format and view">
        <FormatPicker noteId={note.id} />
        {/* Not for a locked note, which shows only as its lock screen (as on phones). */}
        {note.mode === 'markdown' && !note.locked && <PreviewSwitch noteId={note.id} />}
      </Group>
      <Divider />
      {counts && (
        <>
          <Group label="Position and counts">
            <span className="max-md:hidden">
              Ln {counts.line}, Col {counts.col}
            </span>
            <span className={counts.selected ? 'max-md:hidden' : undefined}>
              {!counts.big && `${plural(counts.words, 'word')} · `}
              {plural(counts.chars, 'char')}
              {!counts.big &&
                counts.words > 0 &&
                ` · ${readingMinutes(counts.words).toLocaleString()} min read`}
            </span>
            {!note.locked && !big && <GoalButton note={note} words={words} />}
            {counts.selected && <span className="text-fg">{selectionLabel(counts.selected)}</span>}
          </Group>
          <Divider />
        </>
      )}
      <Group label="Note settings">
        <button
          type="button"
          aria-pressed={note.wrap}
          title="Wrap long lines"
          onClick={() => getStore().getState().toggleWrap(note.id)}
          className={`rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg aria-pressed:text-fg max-xl:hidden ${tap(touch)}`}
        >
          Wrap: {note.wrap ? 'on' : 'off'}
        </button>
        <button
          type="button"
          title="Edit this note’s tags"
          onClick={() => tagsStore.getState().open(note.id)}
          className={`rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg max-lg:hidden ${tap(touch)}`}
        >
          {note.tags?.length ? `Tags: ${note.tags.length}` : 'Add tags'}
        </button>
        {note.mode === 'markdown' && (
          <button
            type="button"
            aria-pressed={liveMarkdown}
            title="Show Markdown formatted as you type, in every Markdown note"
            onClick={() => getStore().getState().updateSettings({ liveMarkdown: !liveMarkdown })}
            className={`rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg aria-pressed:text-fg max-xl:hidden ${tap(touch)}`}
          >
            Live Markdown: {liveMarkdown ? 'on' : 'off'}
          </button>
        )}
        <button
          type="button"
          aria-pressed={spellcheck}
          title="Check spelling in every note"
          onClick={() => getStore().getState().toggleSpellcheck()}
          className={`rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg aria-pressed:text-fg max-xl:hidden ${tap(touch)}`}
        >
          Spelling: {spellcheck ? 'on' : 'off'}
        </button>
        <MoreSettings note={note} position={counts} />
      </Group>
      {isLargeDoc(content.length) && (
        <span className="text-warn" title="Code colours are off so typing stays fast">
          Long note · colours off
        </span>
      )}
    </>
  )
}

export function StatusBar() {
  const note = useAppStore(editingNote)
  const touch = useIsTouch()
  return (
    // Wraps onto a second line rather than cutting text off when it runs out of room (larger
    // text, wider letter and word spacing): the save state is always shown in full. On a phone
    // held sideways it stops above the home bar, its colour carrying on under it.
    <footer
      aria-label="Status bar"
      className="flex min-h-[calc(1.5rem+env(safe-area-inset-bottom))] shrink-0 flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap border-t border-border bg-bg-sunken px-3 pb-[env(safe-area-inset-bottom)] text-ui-11 text-fg-faint tabular-nums"
    >
      {note && <NoteInfo note={note} />}
      <div className="ml-auto flex shrink-0 items-center gap-2 bg-bg-sunken pl-2">
        {note && <PadStatusLoader key={note.id} noteId={note.id} />}
        <SharesIndicator />
        {note && <LinkedFromMenu noteId={note.id} />}
        {note && !note.locked && (
          <Group label="Note actions">
            <button
              type="button"
              aria-label="Version history"
              title="Version history: see and restore earlier versions"
              onClick={() => historyStore.getState().open(note.id)}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg max-lg:hidden ${tap(touch)}`}
            >
              <History size={11} aria-hidden />
              History
            </button>
            <button
              type="button"
              aria-label="Share note"
              title="Share note"
              onClick={() => shareStore.getState().open(note.id)}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-fg ${tap(touch)}`}
            >
              <Share2 size={11} aria-hidden />
              Share
            </button>
          </Group>
        )}
        <Divider />
        <SaveState />
      </div>
    </footer>
  )
}

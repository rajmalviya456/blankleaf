import type { StateCommand } from '@codemirror/state'
import { indentLess, indentMore, toggleComment } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  ArrowDownAZ,
  IndentDecrease,
  IndentIncrease,
  MessageSquareCode,
  Bold,
  Braces,
  CaseSensitive,
  ChevronDown,
  Clock,
  Code,
  Copy,
  Download,
  Heading,
  Italic,
  Link,
  List,
  Mic,
  Minus,
  Plus,
  Printer,
  Quote,
  Redo2,
  Maximize2,
  Search,
  Share2,
  SquareCode,
  Strikethrough,
  Trash2,
  Type,
  Undo2,
  Users,
  WrapText,
  type LucideIcon,
} from 'lucide-react'
import { Fragment, useRef, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { isVoiceSupported, toggleVoice, voiceStore } from '../voice/voice'
import { EDITOR_FONT_MAX, EDITOR_FONT_MIN } from '../../domain/defaults'
import { exportNote } from '../backup/backupActions'
import { exportNoteAs } from '../export/exportNote'
import { getActiveView, noteForView, useActiveView, useActiveViewValue } from '../editor/activeView'
import { editorRedo, editorRedoDepth, editorUndo, editorUndoDepth } from '../editor/undoCommands'
import { PAD_ACTION_LABELS, padActionFor, padStore } from '../pad/padStore'
import { printStore } from '../print/printStore'
import { shareStore } from '../share/shareStore'
import { trashWithUndo } from '../sidebar/trashWithUndo'
import { languageMeta } from '../../domain/languages'
import { OutlineMenu } from './OutlineMenu'
import { shortcutFor } from '../editor/markdownKeys'
import { hasComments } from '../editor/languages'
import { platform } from '../../lib/platform'
import { SymbolPicker } from '../symbols/SymbolPicker'
import { getStore, useAppStore } from '../../store/store'
import { toast } from '../../ui/toast'
import { SizeInput } from '../../ui/SizeInput'
import { useNoteFontSize } from '../editor/useNoteFontSize'
import {
  insertCodeBlock,
  insertLink,
  insertText,
  setHeading,
  toggleInline,
  toggleLinePrefix,
} from './editCommands'
import {
  canFormat,
  runFormatCode,
  runTextEdit,
  runTransform,
  TRANSFORM_IDS,
  TRANSFORM_LABELS,
  type TransformId,
} from './textTools'
import { MoreTools } from './MoreTools'
import { FontChoices } from './FontChoices'
import {
  btn,
  copyAllText,
  item,
  keepMovedFocus,
  menuBtn,
  menuContent,
  useTapToOpen,
} from './toolbarStyles'
import { useFold } from './useFold'

/** Where a new group starts in the Transform menu (a separator goes before it). */
const TRANSFORM_GROUP_START = new Set<TransformId>(['json.toYaml', 'base64.encode', 'url.encode'])

function Btn({
  icon: Icon,
  label,
  onClick,
  disabled,
  focusableWhenDisabled,
  pressed,
  keys,
  tip,
  danger,
}: {
  icon: LucideIcon
  label: string
  onClick(): void
  disabled?: boolean
  /**
   * Disabled with aria-disabled only, for a button that turns itself off as it's used (Undo):
   * a disabled button would drop keyboard focus to the page.
   */
  focusableWhenDisabled?: boolean
  pressed?: boolean
  /** Keyboard shortcut shown in the tooltip. */
  keys?: string
  /** A tooltip other than the name: what a toggle does next. */
  tip?: string
  /** Destructive: turns red on hover and focus. */
  danger?: boolean
}) {
  // Off but still focusable: does nothing and looks off. Only the icon fades, so the focus
  // outline stays at full strength.
  const off = !!disabled && !!focusableWhenDisabled
  const look = danger ? `${btn} hover:text-danger focus-visible:text-danger` : btn
  return (
    <button
      type="button"
      aria-label={label}
      title={tip ?? (keys ? `${label} (${keys})` : label)}
      aria-pressed={pressed}
      aria-disabled={off || undefined}
      disabled={disabled && !off}
      // Keep the editor's selection: don't steal focus on mouse down.
      onMouseDown={(e) => e.preventDefault()}
      onClick={off ? undefined : onClick}
      className={
        off ? `${look} aria-disabled:hover:bg-transparent aria-disabled:hover:text-fg-muted` : look
      }
    >
      <Icon size={15} strokeWidth={1.75} className={off ? 'opacity-35' : undefined} />
    </button>
  )
}

/**
 * The live pad button while the note is live: "Live" in the accent colour, so it shows at a glance
 * that others can edit this note. Its name starts with what it shows, then what it does.
 */
function LivePadBtn({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={`Live: ${label}`}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`${btn.replace('grid ', 'flex ')} gap-1 bg-accent-soft px-1.5 text-ui-11.5 font-medium !text-accent ring-1 ring-accent`}
    >
      <span
        aria-hidden
        className="size-1.5 rounded-full bg-current forced-colors:bg-[CanvasText]"
      />
      <Users size={14} strokeWidth={1.75} aria-hidden />
      Live
    </button>
  )
}

function Menu({
  icon: Icon,
  label,
  disabled,
  children,
}: {
  icon: LucideIcon
  label: string
  disabled?: boolean
  children: ReactNode
}) {
  const { open, onOpenChange, trigger } = useTapToOpen()
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger
        {...trigger}
        aria-label={label}
        title={label}
        disabled={disabled}
        className={menuBtn}
      >
        <Icon size={15} strokeWidth={1.75} />
        <ChevronDown size={11} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          onCloseAutoFocus={keepMovedFocus}
          className={menuContent}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function Item({ onSelect, children }: { onSelect(): void; children: ReactNode }) {
  return (
    <DropdownMenu.Item onSelect={onSelect} className={item}>
      {children}
    </DropdownMenu.Item>
  )
}

/** This note's editor font; "Same as Settings" follows the Settings font again. */
function FontMenu({ noteId }: { noteId: string }) {
  return (
    <Menu icon={Type} label="Font">
      <FontChoices noteId={noteId} />
    </Menu>
  )
}

const Sep = () => <span aria-hidden data-separator className="mx-1.5 h-4 w-px shrink-0 bg-border" />

/**
 * Formatting writes Markdown, so a plain-text note becomes a Markdown note. Undo on the toast
 * switches it back and, if nothing was typed since, takes the formatting out again.
 */
function formatAsMarkdown(noteId: string, view: EditorView, format: (v: EditorView) => unknown) {
  const s = getStore().getState()
  const note = s.notes[noteId]
  if (!note || note.mode === 'markdown') return void format(view)
  const was = note.language
  // A format still being detected just becomes Markdown; one chosen as Plain text changes to it.
  if (was === 'auto') s.setNoteMode(noteId, 'markdown')
  else s.setLanguage(noteId, 'markdown')
  format(view)
  const after = view.state.doc
  toast('Switched this note to Markdown', {
    action: {
      label: 'Undo',
      run: () => {
        // The editor may have been recreated for the new format; its history carries over (a
        // live pad's undo is the pad's own, which takes back only this person's edit).
        const v = getActiveView()
        if (v && v.state.doc.eq(after) && editorUndoDepth(v) > 0) editorUndo(v)
        if (was === 'auto') getStore().getState().setNoteMode(noteId, 'plain')
        else getStore().getState().setLanguage(noteId, was)
      },
    },
  })
}

function MarkdownGroup({ view, noteId }: { view: EditorView | null; noteId: string }) {
  const off = !view
  const markdown = useAppStore((s) => s.notes[noteId]?.mode === 'markdown')
  // The keys only work once the note is Markdown, so plain notes don't advertise them.
  const keys = (label: string) => (markdown ? shortcutFor(label, platform() === 'mac') : undefined)
  const run = (fn: (v: EditorView) => unknown) => () => {
    if (view) formatAsMarkdown(noteId, view, fn)
  }
  return (
    <>
      {markdown && <OutlineMenu noteId={noteId} className={menuBtn} disabled={off} />}
      <Menu icon={Heading} label="Heading" disabled={off}>
        {[1, 2, 3].map((n) => (
          <Item key={n} onSelect={run((v) => setHeading(v, n))}>
            <span className="w-6 font-semibold text-fg-muted">H{n}</span> Heading {n}
          </Item>
        ))}
        {/* Taking a heading out writes no Markdown, so a plain note stays plain. */}
        <Item onSelect={() => view && setHeading(view, 0)}>
          <span className="w-6 text-fg-muted">¶</span> Normal text
        </Item>
      </Menu>
      <Btn
        icon={Bold}
        label="Bold"
        keys={keys('Bold')}
        disabled={off}
        onClick={run((v) => toggleInline(v, '**'))}
      />
      <Btn
        icon={Italic}
        label="Italic"
        keys={keys('Italic')}
        disabled={off}
        onClick={run((v) => toggleInline(v, '_'))}
      />
      <Btn
        icon={Strikethrough}
        label="Strikethrough"
        keys={keys('Strikethrough')}
        disabled={off}
        onClick={run((v) => toggleInline(v, '~~'))}
      />
      <Btn
        icon={Code}
        label="Inline code"
        keys={keys('Inline code')}
        disabled={off}
        onClick={run((v) => toggleInline(v, '`'))}
      />
      <Btn icon={Link} label="Link" keys={keys('Link')} disabled={off} onClick={run(insertLink)} />
      <Menu icon={List} label="List" disabled={off}>
        <Item onSelect={run((v) => toggleLinePrefix(v, '- '))}>• Bulleted list</Item>
        <Item onSelect={run((v) => toggleLinePrefix(v, '1. '))}>1. Numbered list</Item>
        <Item onSelect={run((v) => toggleLinePrefix(v, '- [ ] '))}>☐ Checklist</Item>
      </Menu>
      <Btn
        icon={Quote}
        label="Quote"
        disabled={off}
        onClick={run((v) => toggleLinePrefix(v, '> '))}
      />
      <Btn icon={SquareCode} label="Code block" disabled={off} onClick={run(insertCodeBlock)} />
    </>
  )
}

function TextGroup({
  view,
  noteId,
  foldDate,
}: {
  view: EditorView | null
  noteId: string
  /** The date button has moved into More tools. */
  foldDate: boolean
}) {
  const off = !view
  const wrap = useAppStore((s) => s.notes[noteId]?.wrap ?? true)
  const code = useAppStore((s) => languageMeta(s.notes[noteId]?.language ?? 'auto').kind === 'code')
  const language = useAppStore((s) => s.notes[noteId]?.language ?? 'auto')
  const run = (fn: (v: EditorView) => unknown) => () => view && fn(view)
  // Phones have no Tab key and no Cmd/Ctrl+/, so code notes get buttons for both.
  const edit = (fn: StateCommand) => () => {
    if (!view) return
    fn(view)
    view.focus()
  }
  return (
    <>
      {code && (
        <>
          <Btn icon={IndentIncrease} label="Indent" disabled={off} onClick={edit(indentMore)} />
          <Btn icon={IndentDecrease} label="Outdent" disabled={off} onClick={edit(indentLess)} />
          {/* Not in JSON or Diff, which have no comments. */}
          {hasComments(language) && (
            <Btn
              icon={MessageSquareCode}
              label="Comment line"
              disabled={off}
              onClick={edit(toggleComment)}
            />
          )}
        </>
      )}
      <Menu icon={CaseSensitive} label="Change case" disabled={off}>
        <Item onSelect={run((v) => runTextEdit((m) => m.changeCase(v, 'upper')))}>UPPERCASE</Item>
        <Item onSelect={run((v) => runTextEdit((m) => m.changeCase(v, 'lower')))}>lowercase</Item>
        <Item onSelect={run((v) => runTextEdit((m) => m.changeCase(v, 'title')))}>Title Case</Item>
      </Menu>
      <Menu icon={ArrowDownAZ} label="Line tools" disabled={off}>
        <Item onSelect={run((v) => runTextEdit((m) => m.sortLines(v)))}>Sort lines A→Z</Item>
        <Item onSelect={run((v) => runTextEdit((m) => m.dedupeLines(v)))}>
          Remove duplicate lines
        </Item>
        <Item onSelect={run((v) => runTextEdit((m) => m.trimLines(v)))}>Trim trailing spaces</Item>
      </Menu>
      <Menu icon={Braces} label="Transform" disabled={off}>
        {canFormat(language) && (
          <>
            <Item onSelect={run((v) => runFormatCode(v, language))}>
              Format {languageMeta(language).label}
            </Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
          </>
        )}
        {TRANSFORM_IDS.map((id, i) => (
          <Fragment key={id}>
            {i > 0 && TRANSFORM_GROUP_START.has(id) && (
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
            )}
            <Item onSelect={run((v) => runTransform(v, id))}>{TRANSFORM_LABELS[id]}</Item>
          </Fragment>
        ))}
      </Menu>
      {!foldDate && (
        <Btn
          icon={Clock}
          label="Insert date and time"
          disabled={off}
          onClick={run((v) => insertText(v, new Date().toLocaleString()))}
        />
      )}
      <Btn
        icon={WrapText}
        label="Wrap long lines"
        pressed={wrap}
        onClick={() => getStore().getState().toggleWrap(noteId)}
      />
    </>
  )
}

/** Row of edit and note actions above the editor; adapts to the note's format. */
/** `compact` (phones): text size and the note actions live in the note menu instead. */
export function Toolbar({ noteId, compact = false }: { noteId: string; compact?: boolean }) {
  // Only this note's own editor: a side note showing its preview has none, and its toolbar
  // must not reach into the main note's editor instead.
  const active = useActiveView()
  const view = active && noteForView(active) === noteId ? active : null
  const markdown = useAppStore((s) => s.notes[noteId]?.mode === 'markdown')
  // Plain prose (not code or logs) gets formatting too; code keeps only the text tools.
  const prose = useAppStore((s) => {
    const n = s.notes[noteId]
    return n?.mode === 'plain' && (n.language === 'auto' || n.language === 'plaintext')
  })
  // Text size belongs to this note; Settings holds the size every other note uses.
  const size = useNoteFontSize(noteId)
  const s = () => getStore().getState()
  const setSize = (n: number) => s().setNoteFontSize(noteId, n, false)
  const off = !view
  const listening = useStore(voiceStore, (v) => v.listening)
  // A live pad note's undo is the pad's (only one's own edits), else CodeMirror's history.
  const canUndo = useActiveViewValue((v) => !!v && editorUndoDepth(v) > 0) && !!view
  const canRedo = useActiveViewValue((v) => !!v && editorRedoDepth(v) > 0) && !!view
  const language = useAppStore((s) => s.notes[noteId]?.language ?? 'auto')
  // Start, stop or leave a live pad, by what this note is.
  const padAction = useAppStore((s) => padActionFor(s.notes[noteId]))
  const bar = useRef<HTMLDivElement>(null)
  // Phones scroll their toolbar instead; on laptops the least used tools fold into More tools.
  const fold = useFold(
    bar,
    compact ? 0 : 3,
    `${noteId} ${markdown} ${prose} ${language} ${padAction}`,
  )

  const tools = (
    <>
      <Btn
        icon={Undo2}
        label="Undo"
        disabled={!canUndo}
        focusableWhenDisabled
        onClick={() => view && editorUndo(view)}
      />
      <Btn
        icon={Redo2}
        label="Redo"
        disabled={!canRedo}
        focusableWhenDisabled
        onClick={() => view && editorRedo(view)}
      />
      <Sep />
      {(markdown || prose) && <MarkdownGroup view={view} noteId={noteId} />}
      {prose && <Sep />}
      {!markdown && <TextGroup view={view} noteId={noteId} foldDate={fold >= 3} />}
      {!compact && fold < 2 && (
        <>
          <Sep />
          <FontMenu noteId={noteId} />
          <Btn
            icon={Minus}
            label="Smaller text"
            disabled={size <= EDITOR_FONT_MIN}
            focusableWhenDisabled
            onClick={() => setSize(size - 1)}
          />
          <SizeInput
            label="Text size"
            value={size}
            min={EDITOR_FONT_MIN}
            max={EDITOR_FONT_MAX}
            onCommit={setSize}
            className="h-6 w-9 shrink-0 text-ui-11.5"
          />
          <Btn
            icon={Plus}
            label="Larger text"
            disabled={size >= EDITOR_FONT_MAX}
            focusableWhenDisabled
            onClick={() => setSize(size + 1)}
          />
        </>
      )}
      <Sep />
      <Btn
        icon={Search}
        label="Find and replace"
        disabled={off}
        onClick={() => view && openSearchPanel(view)}
      />
      <SymbolPicker className={btn} view={view} />
      {!compact && fold < 3 && (
        <Btn
          icon={Maximize2}
          label="Zen mode"
          onClick={() => {
            getStore().getState().toggleZen()
            // Zen hides the toolbar, this button with it: back to the note to keep writing.
            setTimeout(() => getActiveView()?.focus())
          }}
        />
      )}
      {!compact && fold < 3 && isVoiceSupported() && (
        <Btn
          icon={Mic}
          // One name, on or off: pressed says which.
          label="Voice typing"
          tip={listening ? 'Stop voice typing' : 'Start voice typing'}
          pressed={listening}
          disabled={off}
          onClick={() => toggleVoice(view)}
        />
      )}
      {!compact && <span data-spacer className="min-w-2 flex-1" />}
      {!compact && fold < 1 && (
        <>
          <Btn icon={Copy} label="Copy all text" onClick={() => void copyAllText(noteId)} />
          <Menu icon={Download} label="Download">
            <Item onSelect={() => exportNote(noteId)}>Original format</Item>
            <Item onSelect={() => void exportNoteAs(noteId, 'html')}>Web page (.html)</Item>
            <Item onSelect={() => void exportNoteAs(noteId, 'docx')}>Word document (.docx)</Item>
          </Menu>
          <Btn
            icon={Printer}
            label="Print or save as PDF…"
            onClick={() => printStore.getState().open(noteId)}
          />
          <Btn
            icon={Share2}
            label="Share via link…"
            onClick={() => shareStore.getState().open(noteId)}
          />
          {padAction === 'start' && (
            <Btn
              icon={Users}
              label={PAD_ACTION_LABELS[padAction]}
              onClick={() => padStore.getState().open(noteId, padAction)}
            />
          )}
          {padAction && padAction !== 'start' && (
            <LivePadBtn
              label={PAD_ACTION_LABELS[padAction]}
              onClick={() => padStore.getState().open(noteId, padAction)}
            />
          )}
          <Sep />
          <Btn icon={Trash2} label="Move to Trash" danger onClick={() => trashWithUndo(noteId)} />
        </>
      )}
    </>
  )

  if (compact)
    return (
      <div
        ref={bar}
        role="toolbar"
        aria-label="Editor toolbar"
        data-compact
        className="np-toolbar-compact flex h-11 shrink-0 items-center gap-0.5 overflow-x-auto bg-bg px-1 pr-11 [scrollbar-width:none]"
      >
        {tools}
      </div>
    )
  return (
    <div
      role="toolbar"
      aria-label="Editor toolbar"
      className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border bg-bg px-2"
    >
      {/* Too narrow even with tools folded away (a tablet with the Notes panel open): the tools
          scroll, with a mouse wheel too, and More tools stays in view beside them. */}
      <div
        ref={bar}
        onWheel={(e) => {
          const row = e.currentTarget
          if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || row.scrollWidth <= row.clientWidth) return
          // Some wheels count in lines (Firefox), most in pixels.
          row.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
        }}
        className="flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {tools}
      </div>
      {fold >= 1 && <MoreTools noteId={noteId} fold={fold} view={view} />}
    </div>
  )
}

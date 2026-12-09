import type { EditorFont, Note, Session, Settings } from './types'

export const CLOSED_STACK_MAX = 20
export const TRASH_RETENTION_DAYS = 30
export const EDITOR_FONT_MIN = 10
export const EDITOR_FONT_MAX = 72
/** 16px is the smallest size at which iOS doesn't zoom into a focused field. */
export const PHONE_FONT_MIN = 16
export const PHONE_FONT_MAX = 72

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  theme: 'system',
  accent: '',
  uiFontSize: 13,
  editorFont: 'mono',
  editorFontSize: 14,
  phoneEditorFontSize: 16,
  lineHeight: 1.6,
  defaultMode: 'plain',
  defaultWrap: true,
  lineNumbers: true,
  tabSize: 2,
  highlightActiveLine: true,
  codeRuler: 80,
  spellLanguage: 'auto',
  showToolbar: true,
  backupReminderDays: 7,
  notesSort: 'edited',
  emojiSkinTone: 0,
  liveMarkdown: false,
  spellcheck: false,
  showOutline: false,
  typewriter: false,
  focusMode: false,
}) as Settings

/** Merge stored settings over defaults, keeping only known keys with matching types. */
export function mergeSettings(stored: Partial<Settings> | undefined): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS }
  if (!stored || typeof stored !== 'object') return out
  const target = out as unknown as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const value = (stored as Record<string, unknown>)[key]
    if (value !== undefined && typeof value === typeof DEFAULT_SETTINGS[key]) target[key] = value
  }
  if (!cleanNoteFont(out.editorFont)) out.editorFont = DEFAULT_SETTINGS.editorFont
  if (!['edited', 'created', 'title'].includes(out.notesSort)) out.notesSort = 'edited'
  if (![0, 1, 2, 3, 4, 5].includes(out.emojiSkinTone)) out.emojiSkinTone = 0
  if (![0, 80, 100, 120].includes(out.codeRuler)) out.codeRuler = DEFAULT_SETTINGS.codeRuler
  if (!['auto', 'en-US', 'en-GB', 'en-AU', 'en-CA', 'es'].includes(out.spellLanguage))
    out.spellLanguage = 'auto'
  // Sizes and choices from a damaged backup or an old version: one out of range could make the
  // app unreadable (an interface size of 0, text 1000px tall), so it goes back to the default.
  const keep = <K extends keyof Settings>(key: K, ok: (v: Settings[K]) => boolean) => {
    if (!ok(out[key])) (out as Settings)[key] = DEFAULT_SETTINGS[key]
  }
  const within = (lo: number, hi: number) => (n: number) => Number.isFinite(n) && n >= lo && n <= hi
  keep('uiFontSize', (n) => [12, 13, 14, 15].includes(n))
  keep('editorFontSize', within(EDITOR_FONT_MIN, EDITOR_FONT_MAX))
  keep('phoneEditorFontSize', within(PHONE_FONT_MIN, PHONE_FONT_MAX))
  keep('lineHeight', within(1.2, 2.2))
  keep('tabSize', (n) => [2, 4, 8].includes(n))
  keep('backupReminderDays', (n) => [0, 3, 7, 14, 30].includes(n))
  return out
}

/**
 * Spell check is one switch for every note. Before, each note had its own: anyone who had
 * turned it on for a note starts with it on, until the app-wide switch is saved.
 */
export function carryOverSpellcheck(
  stored: Partial<Settings> | undefined,
  notes: { spellcheck?: boolean }[],
): boolean {
  if (typeof stored?.spellcheck === 'boolean') return stored.spellcheck
  return notes.some((n) => n.spellcheck === true)
}

export function emptySession(): Session {
  return {
    openTabIds: [],
    activeTabId: null,
    closedStack: [],
    perTab: {},
    sidebar: { open: false, panel: 'notes' },
    zen: false,
  }
}

export function newNoteDraft(
  now: number,
  settings: Settings,
  id: string = crypto.randomUUID(),
): Note {
  return {
    id,
    title: null,
    content: '',
    mode: settings.defaultMode,
    language: 'auto',
    wrap: settings.defaultWrap,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    rev: 0,
  }
}

/** The first note anyone sees, and the "sample note": shows off Markdown, beside its preview. */
export const WELCOME_CONTENT = `# Welcome to Blankleaf

This is a **sample note**. Change anything, it's yours, and delete it when you're done.
Everything saves in this browser as you type. Nothing leaves your device unless you share it.

## A checklist

Tick the boxes in the preview.

- [x] Open Blankleaf
- [ ] Write something
- [ ] Share a note with an encrypted link

## A diagram

\`\`\`mermaid
flowchart LR
  Idea --> Draft --> Share
\`\`\`

## Code

\`\`\`js
const greet = (name) => \`Hello, \${name}!\`
\`\`\`

\`\`\`python
def greet(name):
    return f"Hello, {name}!"
\`\`\`

## Math

$$
e^{i\\pi} + 1 = 0
$$

## Keys

| Keys | What it does |
| --- | --- |
| Ctrl/⌘ K | Command palette |
| Alt N (⌃⌥N on a Mac) | New note |
| Ctrl/⌘ Shift F | Search all notes |
| Ctrl/⌘ / | All keyboard shortcuts |

Back up now and then: Settings → Data → Back up…, or pick a backup folder there. Moving to a new browser? Send or save a backup, then import it in the new one.
`

/**
 * Editor text size for this device: the note's own size if it has one, else Settings. Phones use
 * their own size, never below 16px; so do other touch screens (a tablet, a phone on its side),
 * which iOS would otherwise zoom into as the note takes the cursor.
 */
export function effectiveEditorFontSize(
  s: Pick<Settings, 'editorFontSize' | 'phoneEditorFontSize'>,
  phone: boolean,
  note?: Pick<Note, 'fontSize' | 'phoneFontSize'>,
  touch = false,
): number {
  if (phone) return Math.max(PHONE_FONT_MIN, note?.phoneFontSize ?? s.phoneEditorFontSize)
  const size = note?.fontSize ?? s.editorFontSize
  return touch ? Math.max(PHONE_FONT_MIN, size) : size
}

/** A valid per-note text size for laptops or phones, or undefined. Also cleans backup files. */
export function cleanNoteFontSize(raw: unknown, phone: boolean): number | undefined {
  const [min, max] = phone ? [PHONE_FONT_MIN, PHONE_FONT_MAX] : [EDITOR_FONT_MIN, EDITOR_FONT_MAX]
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max
    ? raw
    : undefined
}

/** The editor fonts, in the order Settings and menus list them. */
export const EDITOR_FONTS: readonly { value: EditorFont; label: string }[] = [
  { value: 'mono', label: 'Monospace' },
  { value: 'sans', label: 'Sans' },
  { value: 'serif', label: 'Serif' },
  { value: 'rounded', label: 'Rounded' },
]

/** A known editor font, or undefined. Also cleans backup files and old settings. */
export function cleanNoteFont(raw: unknown): EditorFont | undefined {
  return EDITOR_FONTS.some((f) => f.value === raw) ? (raw as EditorFont) : undefined
}

/** The font one note is shown in: its own, else the Settings one. */
export function effectiveEditorFont(
  s: Pick<Settings, 'editorFont'>,
  note?: Pick<Note, 'font'>,
): EditorFont {
  return note?.font ?? s.editorFont
}

/** CSS font-family for an editor font (the variables live in styles/index.css). */
export function editorFontStack(font: EditorFont): string {
  return {
    mono: 'var(--font-mono)',
    sans: 'var(--font-ui)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
  }[font]
}

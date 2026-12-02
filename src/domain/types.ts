import type { ThemePref } from '../lib/theme'

export type NoteMode = 'plain' | 'markdown'

export type LanguageId =
  | 'auto'
  | 'plaintext'
  | 'markdown'
  | 'javascript'
  | 'typescript'
  | 'json'
  | 'python'
  | 'sql'
  | 'html'
  | 'css'
  | 'yaml'
  | 'shell'
  | 'log'
  | 'xml'
  | 'toml'
  | 'dockerfile'
  | 'diff'
  | 'java'
  | 'cpp'
  | 'go'
  | 'rust'
  | 'php'
  | 'ruby'
  | 'kotlin'
  | 'csharp'
  | 'swift'
  | 'lua'
  | 'perl'
  | 'powershell'
  | 'r'
  | 'scss'
  | 'less'
  | 'nginx'
  | 'ini'

/** How the notes list is ordered (pinned notes always come first). */
export type NotesSort = 'edited' | 'created' | 'title'

/** A locked note's text, encrypted with its password (see features/lock). */
export interface LockedContent {
  v: 1
  salt: string
  iv: string
  data: string
  iterations: number
  /** The note it was first locked on. Part of what's authenticated, and copied with the data. */
  origin: string
}

/** A note's link to a live pad (see features/pad). Absent on a plain note. */
export interface NotePad {
  id: string
  role: 'owner' | 'guest'
  state: 'live' | 'closed' | 'left'
  endedAt?: number
  /** A closed pad that reached its expiry, rather than one its owner stopped. */
  expired?: true
}

export interface Note {
  id: string
  /** Explicit name; null means "derive from first line" (see displayTitle). */
  title: string | null
  /**
   * Where `title` came from: true when the app made it from the note's text (a copy's
   * "<first line> (copy)"), false when the person typed it. Locking keeps only a typed title.
   * Titles from before this was kept don't say (see keptTitle in features/lock).
   */
  titleFromText?: boolean
  content: string
  mode: NoteMode
  language: LanguageId
  wrap: boolean
  /**
   * Spell check used to be switched per note. Now one app-wide setting decides; this is only
   * read once, so people who had it on for any note start with it on.
   */
  spellcheck?: boolean
  /** Labels for organizing notes (see domain/tags). */
  tags?: string[]
  /** Target number of words for this note. */
  wordGoal?: number
  /** This note's text size on laptops, when it differs from Settings. */
  fontSize?: number
  /** This note's text size on phones, when it differs from Settings. */
  phoneFontSize?: number
  /** This note's editor font, when it differs from Settings. */
  font?: EditorFont
  /** Set when the note is a live pad. Never copied by a duplicate, and dropped on import. */
  pad?: NotePad
  /** Set when the note is password-locked; `content` is then empty. */
  locked?: LockedContent
  pinned: boolean
  createdAt: number
  /**
   * Moves with every change, a pin or a trip to Trash too: when two windows or an import hold
   * different copies of a note, the newer one wins.
   */
  updatedAt: number
  /**
   * When the note's text or title last changed: what "Last edited" shows and sorts by. Notes
   * saved before this was kept don't have it; their `updatedAt` stands in (see lastEdited).
   */
  editedAt?: number
  /** Set when moved to Trash. */
  deletedAt: number | null
  /** Incremented on every successful save; used for cross-window compare-and-set. */
  rev: number
}

export type PreviewMode = 'edit' | 'split' | 'preview'

export interface TabViewState {
  anchor: number
  head: number
  scrollTop: number
  previewMode: PreviewMode
  /** User toggled wrap on this tab, so format changes stop choosing it. */
  wrapTouched?: boolean
}

export type SidePanel = 'notes' | 'search' | 'trash'

export interface Session {
  openTabIds: string[]
  activeTabId: string | null
  /** Most recent last. Capped at CLOSED_STACK_MAX. */
  closedStack: string[]
  perTab: Record<string, TabViewState>
  sidebar: { open: boolean; panel: SidePanel }
  zen: boolean
  /** Note shown beside the active one on wide screens. */
  splitNoteId?: string | null
}

/** Editor typeface. All use fonts already on the device, so nothing downloads. */
export type EditorFont = 'mono' | 'sans' | 'serif' | 'rounded'

export interface Settings {
  theme: ThemePref
  /** '' means use the theme's default accent. */
  accent: string
  uiFontSize: number
  editorFont: EditorFont
  editorFontSize: number
  /** Phones keep their own text size so the laptop's never changes from a phone. */
  phoneEditorFontSize: number
  lineHeight: number
  defaultMode: NoteMode
  defaultWrap: boolean
  lineNumbers: boolean
  tabSize: number
  highlightActiveLine: boolean
  /** A faint line at this column in code notes; 0 for none. */
  codeRuler: number
  /** Dictionary for spell check; 'auto' follows the browser's language. */
  spellLanguage: 'auto' | 'en-US' | 'en-GB' | 'en-AU' | 'en-CA' | 'es'
  showToolbar: boolean
  /** 0 disables the reminder. */
  backupReminderDays: number
  notesSort: NotesSort
  /** Markdown notes hide their marks and look formatted while you type. */
  liveMarkdown: boolean
  /** Underline misspelled words, in every note. */
  spellcheck: boolean
  /** A list of the headings beside Markdown notes. */
  showOutline: boolean
  /** Keep the line you're typing on in the middle of the editor. */
  typewriter: boolean
  /** Dim every paragraph except the one you're in. */
  focusMode: boolean
  /** Skin tone for people emoji: 0 is the default yellow, 1 (light) to 5 (dark). */
  emojiSkinTone: number
}

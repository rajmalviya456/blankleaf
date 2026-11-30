/**
 * Whole-app backup files: build, parse (defensively — the file is untrusted input) and plan
 * how an import merges with what's already here.
 */
import { VERSIONS_KEPT } from '../../db/versionsRepo'
import { DEFAULT_SETTINGS, mergeSettings } from '../../domain/defaults'
import { LANGUAGES } from '../../domain/languages'
import { cleanLocked } from '../../domain/locked'
import { cleanTags } from '../../domain/tags'
import { cleanWordGoal } from '../../domain/wordGoal'
import { cleanNoteFont, cleanNoteFontSize } from '../../domain/defaults'
import type { LanguageId, Note, Settings } from '../../domain/types'
import { isDictionaryWord, personalWords } from '../spell/personalDictionary'

export const BACKUP_SCHEMA_VERSION = 1
/** Backups made before the rename say "notepadz"; they import the same way. */
const BACKUP_APPS: readonly unknown[] = ['blankleaf', 'notepadz']

/** Cheap check on a file's start: is this (probably) one of our backups? */
export function looksLikeBackup(text: string): boolean {
  return /^\s*\{/.test(text) && /"app"\s*:\s*"(blankleaf|notepadz)"/.test(text.slice(0, 2000))
}

/** Importing refuses backup files bigger than this. */
export const BACKUP_IMPORT_MAX_BYTES = 500 * 1024 * 1024
/**
 * A backup's text stays under this, so the file always imports again: encrypted where the
 * browser can't compress it first, it grows by a third, to about 470 MB.
 */
export const BACKUP_MAX_BYTES = 350 * 1024 * 1024

/** An earlier state of a note (see db/versionsRepo). */
export interface BackupVersion {
  noteId: string
  at: number
  content: string
}

export interface Backup {
  app: 'blankleaf'
  schemaVersion: number
  exportedAt: number
  notes: Note[]
  settings: Settings
  /** Optional, so backups stay readable by builds from before version history. */
  versions?: BackupVersion[]
  /** Words added to the spelling dictionary; optional for the same reason. */
  dictionary?: string[]
}

export type BackupErrorKind = 'not-json' | 'not-blankleaf' | 'bad-schema' | 'too-new'

export class BackupError extends Error {
  readonly kind: BackupErrorKind

  constructor(kind: BackupErrorKind) {
    super(
      {
        'not-json': 'This file isn’t valid JSON.',
        'not-blankleaf': 'This file isn’t a Blankleaf backup.',
        'bad-schema': 'This backup is damaged and can’t be read.',
        'too-new': 'This backup was made by a newer version of Blankleaf.',
      }[kind],
    )
    this.kind = kind
  }
}

export function buildBackup(
  notes: Note[],
  settings: Settings,
  now: number,
  versions: BackupVersion[] = [],
  dictionary: string[] = personalWords(),
): Backup {
  return {
    app: 'blankleaf',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now,
    notes,
    settings,
    ...(versions.length ? { versions } : {}),
    ...(dictionary.length ? { dictionary } : {}),
  }
}

/** A text's size in the file (UTF-8), worked out without encoding it. */
function byteSize(text: string): number {
  // ASCII is a byte a character: only the other characters add to its length.
  const others = text.replace(/[^\u0080-\uffff]+/g, '')
  let size = text.length
  for (let i = 0; i < others.length; i++) {
    const c = others.charCodeAt(i)
    // Two bytes up to U+07FF, three above it, and four for an emoji's pair of surrogates.
    size += c < 0x800 || (c >= 0xd800 && c <= 0xdfff) ? 1 : 2
  }
  return size
}

/** `json` set in `spaces` more spaces on each of its lines but the first, as inside the file. */
const nested = (json: string, spaces: number) => json.replace(/\n/g, `\n${' '.repeat(spaces)}`)

/** What the list adds around its versions, less the comma the last one goes without. */
const LIST_BYTES = 20

/**
 * The backup file's text. If version history would make it too big to import again, the oldest
 * versions are left out until it fits (all of them, if the notes alone fill it): the notes
 * themselves matter more. `leftOut` says how many.
 */
export function backupText(
  notes: Note[],
  settings: Settings,
  now: number,
  versions: BackupVersion[],
  maxBytes: number = BACKUP_MAX_BYTES,
): { text: string; withVersions: boolean; leftOut: number } {
  // The file is put together from its parts, each made into text once (as JSON.stringify would
  // set it out): the notes and settings, then the versions that fit, and the dictionary last.
  const { dictionary, ...rest } = buildBackup(notes, settings, now)
  const head = JSON.stringify(rest, null, 2).slice(0, -2) // without its closing "\n}"
  const tail = dictionary
    ? `,\n  "dictionary": ${nested(JSON.stringify(dictionary, null, 2), 2)}\n}`
    : '\n}'
  const bare = head + tail
  // Measured before the file is made, newest first, so one too big is never put in at all. Each
  // goes in as it was measured: set in four spaces, with a comma and line break before the next.
  // A character takes three bytes at most: only once something might not fit is anything
  // measured to the byte.
  const newest = [...versions].sort((a, b) => b.at - a.at)
  const kept = new Map<BackupVersion, string>()
  const most = (text: string) => text.length * 3
  let exact = false
  let room = maxBytes - most(bare) - LIST_BYTES
  for (const v of newest) {
    const text = `    ${nested(JSON.stringify(v, null, 2), 4)}`
    if (!exact && room < most(text) + 2) {
      exact = true
      for (const t of [bare, ...kept.values()]) room += most(t) - byteSize(t)
    }
    if ((room -= (exact ? byteSize(text) : most(text)) + 2) < 0) break
    kept.set(v, text)
  }
  if (!kept.size) return { text: bare, withVersions: false, leftOut: versions.length }
  const list = versions.flatMap((v) => kept.get(v) ?? []).join(',\n')
  return {
    text: `${head},\n  "versions": [\n${list}\n  ]${tail}`,
    withVersions: true,
    leftOut: versions.length - kept.size,
  }
}

/** The versions a backup left out, mid-sentence: "the oldest version", "the 3 oldest versions". */
export const oldestVersions = (n: number) =>
  n === 1 ? 'the oldest version' : `the ${n} oldest versions`

/** Keep valid versions of the backup's own notes, newest `VERSIONS_KEPT` per note. */
function cleanVersions(raw: unknown, notes: Note[], made: number): BackupVersion[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set(notes.map((n) => n.id))
  const perNote = new Map<string, BackupVersion[]>()
  for (const v of raw as Partial<BackupVersion>[]) {
    if (!v || typeof v !== 'object') continue
    const { noteId, at, content } = v
    if (typeof noteId !== 'string' || !ids.has(noteId)) continue
    if (typeof at !== 'number' || !Number.isFinite(at)) continue
    if (typeof content !== 'string' || !content) continue
    // No later than the backup, as the notes' own times (see backupTime). An early one stays:
    // it's simply the oldest, the first to make room, and its text is kept.
    const version = { noteId, at: Math.min(at, made), content }
    const list = perNote.get(noteId)
    if (list) list.push(version)
    else perNote.set(noteId, [version])
  }
  return [...perNote.values()].flatMap((list) =>
    list.sort((a, b) => b.at - a.at).slice(0, VERSIONS_KEPT),
  )
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function backupFileName(now: number): string {
  const d = new Date(now)
  return `blankleaf-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`
}

const LANGUAGE_IDS = new Set<string>(['auto', ...LANGUAGES.map((l) => l.id)])

const DAY = 24 * 60 * 60 * 1000
/** Blankleaf didn't exist before 2000: an earlier time in a backup is damage, not a date. */
const EARLIEST = Date.UTC(2000, 0, 1)

/** Whether a time from the backup could be right: from 2000 until `latest`. */
const couldBe = (v: unknown, latest: number): v is number =>
  typeof v === 'number' && v >= EARLIEST && v <= latest

/**
 * When the backup was made. Another device's clock can be hours off (a wrong time zone), so up
 * to a day ahead of this one is fine; any later, or no time at all, counts as now.
 */
const madeAt = (v: unknown, now: number) => (couldBe(v, now + DAY) ? v : now)

/**
 * A time from the backup, moved to the nearest that could be right: 2000 at the earliest, and
 * no later than the backup itself was made, as nothing in it can be newer. Left far ahead (a
 * damaged file, a hand edit), it would make its note newer than any edit here, so each import
 * would overwrite them again; the backup's own time stays the same however often it's
 * imported. Too early, it stays older than anything here. `undefined` if it isn't a time.
 */
function backupTime(v: unknown, made: number): number | undefined {
  if (typeof v !== 'number' || Number.isNaN(v)) return undefined
  return Math.min(Math.max(v, EARLIEST), made)
}

/** Coerce one untrusted record into a Note, or null if it has no usable id/content. */
function cleanNote(raw: unknown, made: number): Note | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id || r.id.length > 200) return null
  if (typeof r.content !== 'string') return null
  const createdAt = backupTime(r.createdAt, made) ?? made
  const tags = cleanTags(r.tags)
  const wordGoal = cleanWordGoal(r.wordGoal)
  const fontSize = cleanNoteFontSize(r.fontSize, false)
  const phoneFontSize = cleanNoteFontSize(r.phoneFontSize, true)
  const font = cleanNoteFont(r.font)
  const locked = cleanLocked(r.locked)
  // Damaged lock data must never turn a locked note into an empty one.
  if (r.locked !== undefined && !locked) return null
  return {
    id: r.id,
    title: typeof r.title === 'string' && r.title.trim() ? r.title : null,
    // Whether the title was typed or made from the text: locking keeps only a typed one.
    ...(typeof r.titleFromText === 'boolean' ? { titleFromText: r.titleFromText } : {}),
    content: r.content,
    mode: r.mode === 'markdown' ? 'markdown' : 'plain',
    language: (typeof r.language === 'string' && LANGUAGE_IDS.has(r.language)
      ? r.language
      : 'auto') as LanguageId,
    wrap: typeof r.wrap === 'boolean' ? r.wrap : true,
    ...(r.spellcheck === true ? { spellcheck: true } : {}),
    ...(tags.length ? { tags } : {}),
    ...(wordGoal ? { wordGoal } : {}),
    ...(fontSize ? { fontSize } : {}),
    ...(phoneFontSize ? { phoneFontSize } : {}),
    ...(font ? { font } : {}),
    ...(locked ? { locked, content: '' } : {}),
    pinned: r.pinned === true,
    createdAt,
    updatedAt: backupTime(r.updatedAt, made) ?? createdAt,
    // Backups from before it was kept have none, and one that can't be right is dropped:
    // updatedAt stands in.
    ...(couldBe(r.editedAt, made) ? { editedAt: r.editedAt } : {}),
    // In Trash in the backup stays in Trash here, whatever time it gives.
    deletedAt: backupTime(r.deletedAt, made) ?? null,
    // Revisions are per-database; an imported note starts fresh here.
    rev: 0,
  }
}

export function parseBackup(text: string, now: number = Date.now()): Backup {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new BackupError('not-json')
  }
  if (!data || typeof data !== 'object' || !BACKUP_APPS.includes((data as { app?: unknown }).app))
    throw new BackupError('not-blankleaf')
  const d = data as Record<string, unknown>
  if (typeof d.schemaVersion !== 'number' || !Array.isArray(d.notes))
    throw new BackupError('bad-schema')
  if (d.schemaVersion > BACKUP_SCHEMA_VERSION) throw new BackupError('too-new')
  const made = madeAt(d.exportedAt, now)
  const seen = new Set<string>()
  const notes: Note[] = []
  for (const raw of d.notes) {
    const n = cleanNote(raw, made)
    if (n && !seen.has(n.id)) {
      seen.add(n.id)
      notes.push(n)
    }
  }
  const versions = cleanVersions(d.versions, notes, made)
  const dictionary = Array.isArray(d.dictionary)
    ? [...new Set(d.dictionary.filter(isDictionaryWord))].slice(0, 10_000)
    : []
  return {
    app: 'blankleaf',
    schemaVersion: d.schemaVersion,
    exportedAt: made,
    notes,
    settings: mergeSettings(d.settings as Partial<Settings> | undefined),
    ...(versions.length ? { versions } : {}),
    ...(dictionary.length ? { dictionary } : {}),
  }
}

export interface ImportPlan {
  add: Note[]
  update: Note[]
  unchanged: number
  olderSkipped: number
  /** Notes in the backup that were permanently deleted here; only restored on request. */
  deletedRestorable: Note[]
  /** Ids of notes in `add` and `update` that are in Trash in the backup, so go to Trash here. */
  toTrash: string[]
  /** Version history carried by the backup. */
  versions?: BackupVersion[]
  /** The backup's settings; they replace the ones here only on request. */
  settings: Settings
  /** Words added to the spelling dictionary; added to the ones here, none taken away. */
  dictionary: string[]
}

/** Whether two sets of settings are the same, setting by setting. */
export function sameSettings(a: Settings, b: Settings): boolean {
  return (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).every((k) => a[k] === b[k])
}

export function planImport(
  existing: Record<string, Note>,
  tombstoneIds: Set<string>,
  backup: Backup,
): ImportPlan {
  const plan: ImportPlan = {
    add: [],
    update: [],
    unchanged: 0,
    olderSkipped: 0,
    deletedRestorable: [],
    toTrash: [],
    ...(backup.versions ? { versions: backup.versions } : {}),
    settings: backup.settings,
    dictionary: backup.dictionary ?? [],
  }
  for (const n of backup.notes) {
    const current = existing[n.id]
    if (!current) {
      if (tombstoneIds.has(n.id)) plan.deletedRestorable.push(n)
      else {
        plan.add.push(n)
        if (n.deletedAt !== null) plan.toTrash.push(n.id)
      }
    } else if (n.updatedAt > current.updatedAt) {
      plan.update.push(n)
      // One already in Trash here just stays there.
      if (n.deletedAt !== null && current.deletedAt === null) plan.toTrash.push(n.id)
    } else if (n.updatedAt < current.updatedAt) plan.olderSkipped++
    else plan.unchanged++
  }
  return plan
}

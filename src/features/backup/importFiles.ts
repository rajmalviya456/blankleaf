import { newNoteDraft } from '../../domain/defaults'
import { EXTENSION_ALIASES, LANGUAGES, languageMeta } from '../../domain/languages'
import { documentTitle } from '../../domain/title'
import type { LanguageId, Note, Settings } from '../../domain/types'

/** A file name's extension: letters and digits after its last dot ("Dr. Smith notes" has none). */
const EXTENSION = /\.([a-z0-9]+)$/i

function languageForFile(name: string): LanguageId {
  if (/^dockerfile$/i.test(name)) return 'dockerfile'
  if (/^(gemfile|rakefile)$/i.test(name)) return 'ruby'
  const ext = EXTENSION.exec(name)?.[1]?.toLowerCase()
  if (!ext) return 'auto'
  return LANGUAGES.find((l) => l.ext === ext)?.id ?? EXTENSION_ALIASES[ext] ?? 'auto'
}

/** A dropped or picked text file becomes a new note named after the file. */
export function fileToNote(name: string, text: string, now: number, settings: Settings): Note {
  const language = languageForFile(name)
  const draft = newNoteDraft(now, settings)
  const kind = language === 'auto' ? null : languageMeta(language).kind
  return {
    ...draft,
    title: name.replace(EXTENSION, '') || name,
    content: text,
    language,
    mode: language === 'markdown' ? 'markdown' : 'plain',
    wrap: kind ? kind === 'text' : draft.wrap,
  }
}

const MIME: Record<string, string> = {
  md: 'text/markdown',
  json: 'application/json',
  html: 'text/html',
  css: 'text/css',
  xml: 'application/xml',
  js: 'text/javascript',
}

/** Most systems allow 255 bytes (UTF-8) in a file name, extension included. */
const NAME_BYTES = 255
/** Kept free after a title for its extension, such as ".md", ".docx" or ".dockerfile". */
const EXTENSION_BYTES = 16

const utf8 = new TextEncoder()
const graphemes =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

/** The start of `text` that fits in `max` bytes, cut between characters as people see them. */
function cutToBytes(text: string, max: number): string {
  if (utf8.encode(text).length <= max) return text
  // An emoji or a letter with its accent is kept whole or left out, never split.
  const parts = graphemes ? Array.from(graphemes.segment(text), (s) => s.segment) : text
  let cut = ''
  let used = 0
  for (const part of parts) {
    used += utf8.encode(part).length
    if (used > max) break
    cut += part
  }
  return cut.trimEnd()
}

/** `base` and then `end` (" (2).md"), the base shortened so the name fits in 255 bytes. */
export function fileNameWith(base: string, end: string): string {
  return cutToBytes(base, NAME_BYTES - utf8.encode(end).length) + end
}

/** Names Windows keeps for devices, with or without an extension ("con.txt" is one too). */
const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?=\.|$)/i

/** The note's title, safe to use as a file name, with room left for an extension. */
export function noteFileBase(note: Note): string {
  const title = documentTitle(note)
    .replace(/[/\\:*?"<>|]/g, '-')
    // Control characters (a tab, NUL) become spaces. Direction marks and zero-widths go: they
    // hide in a name or make it read backwards (U+202E and "gnp.exe" shows as "exe.png").
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '')
    // A leading dot hides a file; Windows drops trailing dots and spaces.
    .replace(/^[.\s]+/, '')
  const base = cutToBytes(title, NAME_BYTES - EXTENSION_BYTES)
    .replace(/[.\s]+$/, '')
    .replace(RESERVED, '$1_')
  return base || 'Untitled'
}

/** File name, type and text for exporting a single note. */
export function noteExportFile(note: Note): { name: string; mime: string; text: string } {
  const lang = note.language === 'auto' && note.mode === 'markdown' ? 'markdown' : note.language
  const ext = languageMeta(lang).ext
  return {
    name: `${noteFileBase(note)}.${ext}`,
    mime: `${MIME[ext] ?? 'text/plain'};charset=utf-8`,
    text: note.content,
  }
}

/** Heuristic: a NUL byte in the first 8KB means this isn't a text file. */
export function isProbablyBinary(text: string): boolean {
  return text.slice(0, 8192).includes('\0')
}

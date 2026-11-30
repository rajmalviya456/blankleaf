/**
 * The toolbar's text tools as menus and the palette list them. Their code (JSON, YAML, Base64,
 * the code formatters) downloads the first time one is used, so it isn't part of start-up.
 */
import type { EditorView } from '@codemirror/view'
import type { LanguageId } from '../../domain/types'
import { toast } from '../../ui/toast'

export const TRANSFORM_LABELS = {
  'json.format': 'Format JSON',
  'json.minify': 'Minify JSON',
  'json.toYaml': 'JSON → YAML',
  'yaml.toJson': 'YAML → JSON',
  'base64.encode': 'Base64 encode',
  'base64.decode': 'Base64 decode',
  'url.encode': 'URL encode',
  'url.decode': 'URL decode',
} as const

export type TransformId = keyof typeof TRANSFORM_LABELS
export const TRANSFORM_IDS = Object.keys(TRANSFORM_LABELS) as TransformId[]

/** Languages Format code can read: Prettier's, and SQL. */
export const FORMATTABLE = [
  'javascript',
  'typescript',
  'css',
  'scss',
  'less',
  'html',
  'yaml',
  'markdown',
  'sql',
] as const satisfies readonly LanguageId[]

export const canFormat = (language: LanguageId): boolean =>
  (FORMATTABLE as readonly LanguageId[]).includes(language)

/** A tool's code; a download that fails is said once, and tried again next time. */
async function load<T>(code: () => Promise<T>): Promise<T | null> {
  try {
    return await code()
  } catch (e) {
    console.error('Blankleaf: couldn’t load a text tool', e)
    toast('Couldn’t load that tool. Check your connection, then try again.', { tone: 'warn' })
    return null
  }
}

/** A transform on the selection (or the whole note); problems become a toast. */
export async function runTransform(view: EditorView, id: TransformId): Promise<void> {
  await (await load(() => import('./transforms')))?.runTransform(view, id)
}

/** Format the selection (or the whole note) as `language`; problems become a toast. */
export async function runFormatCode(view: EditorView, language: LanguageId): Promise<void> {
  await (await load(() => import('./formatCode')))?.runFormatCode(view, language)
}

/** Change case or a line tool on the selection (or the note): their code loads on first use. */
export async function runTextEdit(
  apply: (edits: typeof import('./textEdits')) => unknown,
): Promise<void> {
  const edits = await load(() => import('./textEdits'))
  if (edits) apply(edits)
}

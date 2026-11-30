/**
 * Text and developer tools: JSON, YAML, Base64 and URL encoding. Each acts on the selection,
 * or on the whole note when nothing is selected, as one undoable edit.
 */
import { indentUnit } from '@codemirror/language'
import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { TRANSFORM_IDS, TRANSFORM_LABELS, type TransformId } from './textTools'

export class TransformError extends Error {}

const why = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0] : String(e))

/** Valid JSON's pieces as written: strings, numbers and words whole, then brackets and commas. */
const JSON_PIECE = /"(?:[^"\\]|\\.)*"|[^\s"{}[\]:,]+|[{}[\]:,]/g

/** A decimal such as -1.50e2 as its significant digits and exponent ("-15e1"); null if not one. */
function digits(src: string): string | null {
  const m = /^([-+]?)(\d*)(?:\.(\d*))?(?:e([-+]?\d+))?$/i.exec(src)
  if (!m || !(m[2] || m[3])) return null
  const [, sign, int, frac = '', exp = '0'] = m
  const zeros = /^0*/.exec(int + frac)![0].length
  const sig = (int + frac).slice(zeros).replace(/0+$/, '')
  return sig ? `${sign === '-' ? '-' : ''}${sig}e${Number(exp) + int.length - zeros - 1}` : '0'
}

/** Whether the number written as `src` comes out as exactly `value`. */
function exact(src: string, value: number): boolean {
  if (!Number.isFinite(value)) return false
  const d = digits(src)
  // Whole numbers (YAML's 0x1F and 0o17 too) are exact up to 2^53.
  if (d === null || /^[-+]?\d+$/.test(src))
    return !Number.isInteger(value) || Number.isSafeInteger(value)
  return d === digits(String(value))
}

/**
 * JavaScript numbers round whole numbers past 2^53 (IDs, snowflakes) and long decimals, and
 * overflow to Infinity: refuse, don't corrupt.
 */
function checkNumber(src: string, value: number) {
  if (exact(src, value)) return
  // Say which way it fails: too big (IDs, 1e400), or too many digits (long decimals, 1e-400).
  const big = !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER
  throw new TransformError(
    big
      ? `Not changed: ${src} is too large to keep exact.`
      : `Not changed: ${src} has more digits than can be kept exact.`,
  )
}

/** The pieces of `text`, which must be valid JSON. */
function jsonPieces(text: string): string[] {
  try {
    JSON.parse(text)
  } catch (e) {
    throw new TransformError(`Not valid JSON: ${why(e)}`)
  }
  return text.match(JSON_PIECE) ?? []
}

/**
 * JSON laid out again from what's written, not from its value: keys stay in their order,
 * repeats included, and numbers and strings keep their spelling. `indent` null: on one line.
 */
function layoutJson(text: string, indent: string | null): string {
  const pieces = jsonPieces(text)
  let out = ''
  let depth = 0
  const line = () => (indent === null ? '' : '\n' + indent.repeat(depth))
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]
    if (p === '{' || p === '[') {
      // Empty stays {} or [].
      if (pieces[i + 1] === '}' || pieces[i + 1] === ']') out += p + pieces[++i]
      else {
        depth++
        out += p + line()
      }
    } else if (p === '}' || p === ']') {
      depth--
      out += line() + p
    } else if (p === ',') out += ',' + line()
    else if (p === ':') out += indent === null ? ':' : ': '
    else out += p
  }
  return out
}

/**
 * JSON for YAML's data (mappings as Maps), laid out as JSON.stringify(…, null, 2) would, but
 * with each mapping's keys in the order they were written: a plain object puts "2023" before
 * "2024". Keys JSON can't hold apart (1 and "1"), or at all (a list), are refused.
 */
function jsonOf(value: unknown, indent = ''): string {
  const inner = indent + '  '
  if (value instanceof Map) {
    if (!value.size) return '{}'
    const keys = new Set<string>()
    const rows = [...value].map(([k, v]) => {
      if (k !== null && typeof k === 'object')
        throw new TransformError(
          'Not changed: JSON keys must be text, and this YAML has a key that’s a list or mapping.',
        )
      const key = String(k)
      if (keys.has(key))
        throw new TransformError(
          `Not changed: two keys would both be “${key}” in JSON, and JSON keys must be unique.`,
        )
      keys.add(key)
      return `${inner}${JSON.stringify(key)}: ${jsonOf(v, inner)}`
    })
    return `{\n${rows.join(',\n')}\n${indent}}`
  }
  if (Array.isArray(value))
    return value.length
      ? `[\n${value.map((v) => inner + jsonOf(v, inner)).join(',\n')}\n${indent}]`
      : '[]'
  return JSON.stringify(value) ?? 'null'
}

/**
 * The value of `text` (valid JSON) with objects as Maps, so YAML gets the keys in their order
 * ("2024" before "2023"). YAML can't repeat a key, and numbers must stay exact: either refuses.
 */
function orderedJson(text: string): unknown {
  const pieces = jsonPieces(text)
  let i = 0
  const value = (): unknown => {
    const p = pieces[i++]
    if (p === '{') {
      const map = new Map<string, unknown>()
      while (pieces[i] !== '}') {
        const written = pieces[i]
        const key = JSON.parse(written) as string
        i += 2 // the key and its colon
        if (map.has(key))
          throw new TransformError(
            `Not changed: the key ${written} appears more than once, and YAML keys must be unique.`,
          )
        map.set(key, value())
        if (pieces[i] === ',') i++
      }
      i++
      return map
    }
    if (p === '[') {
      const list: unknown[] = []
      while (pieces[i] !== ']') {
        list.push(value())
        if (pieces[i] === ',') i++
      }
      i++
      return list
    }
    const v: unknown = JSON.parse(p)
    if (typeof v === 'number') checkNumber(p, v)
    return v
  }
  return value()
}

async function yaml() {
  return import('yaml')
}

function toBase64(text: string): string {
  let bin = ''
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b)
  return btoa(bin)
}

function fromBase64(text: string): string {
  const clean = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  try {
    const bin = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4))
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new TransformError('Not valid Base64 text.')
  }
}

export const TRANSFORMS = {
  'json.format': {
    label: TRANSFORM_LABELS['json.format'],
    run: (t: string, indent = '  ') => layoutJson(t, indent),
  },
  'json.minify': {
    label: TRANSFORM_LABELS['json.minify'],
    run: (t: string) => layoutJson(t, null),
  },
  'json.toYaml': {
    label: TRANSFORM_LABELS['json.toYaml'],
    run: async (t: string) => (await yaml()).stringify(orderedJson(t)),
  },
  'yaml.toJson': {
    label: TRANSFORM_LABELS['yaml.toJson'],
    run: async (t: string) => {
      const { parseDocument, visit } = await yaml()
      let data: unknown
      try {
        const doc = parseDocument(t)
        if (doc.errors.length) throw doc.errors[0]
        // As for JSON → YAML: numbers must come out exactly as written.
        visit(doc, {
          Scalar: (_, n) => {
            if (typeof n.value === 'number') checkNumber(n.source ?? String(n.value), n.value)
          },
        })
        data = doc.toJS({ mapAsMap: true })
      } catch (e) {
        if (e instanceof TransformError) throw e
        throw new TransformError(`Not valid YAML: ${why(e)}`)
      }
      return jsonOf(data)
    },
  },
  'base64.encode': { label: TRANSFORM_LABELS['base64.encode'], run: toBase64 },
  'base64.decode': { label: TRANSFORM_LABELS['base64.decode'], run: fromBase64 },
  'url.encode': {
    label: TRANSFORM_LABELS['url.encode'],
    run: (t: string) => encodeURIComponent(t),
  },
  'url.decode': {
    label: TRANSFORM_LABELS['url.decode'],
    run: (t: string) => {
      try {
        return decodeURIComponent(t)
      } catch {
        throw new TransformError('Not valid URL encoding.')
      }
    },
  },
} satisfies Record<TransformId, { label: string; run(text: string): string | Promise<string> }>

export { TRANSFORM_IDS, type TransformId }

/**
 * Apply a transform to each selected range (or the whole note). Throws a TransformError with a
 * readable message when the text can't be transformed; the note is then left untouched.
 */
export function applyTransform(view: EditorView, id: TransformId): Promise<void> {
  return applyToText(view, TRANSFORMS[id].run)
}

/** The part of `text` (at `from`) that `insert` really changes: their shared start and end stay. */
function smallestChange({ from, text, insert }: { from: number; text: string; insert: string }) {
  const most = Math.min(text.length, insert.length)
  let start = 0
  while (start < most && text.charCodeAt(start) === insert.charCodeAt(start)) start++
  let end = 0
  while (
    end < most - start &&
    text.charCodeAt(text.length - 1 - end) === insert.charCodeAt(insert.length - 1 - end)
  )
    end++
  return {
    from: from + start,
    to: from + text.length - end,
    insert: insert.slice(start, insert.length - end),
  }
}

type Diff = (typeof import('@codemirror/merge'))['diff']

/** The characters of `text` that aren't spaces, in lower case, and where each one is. */
function marks(text: string): { chars: string; at: number[] } {
  let chars = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue
    const low = text[i].toLowerCase()
    chars += low.length === 1 ? low : text[i]
    at.push(i)
  }
  return { chars, at }
}

/**
 * Where a cursor in `before` goes in `after`, the same text reformatted: just before the
 * character it was before, or, at the end of a line, just after the one it followed (and a `;`
 * added there). Formatters change spaces and the case of keywords, and add the odd semicolon
 * or change quotes, so the two are lined up (`diff`) ignoring spaces and case.
 */
function cursorPlacer(before: string, after: string, diff: Diff | null) {
  const a = marks(before)
  const b = marks(after)
  const changes =
    diff && a.chars !== b.chars ? diff(a.chars, b.chars, { scanLimit: 500, timeout: 100 }) : []
  /** How many of `after`'s characters stand for the first `n` of `before`'s. */
  const counted = (n: number) => {
    let shift = 0
    for (const c of changes) {
      if (n < c.fromA) break
      // At or inside a change: past what was added there, or as far into what replaced it.
      if (n <= c.toA) return n === c.toA ? c.toB : c.fromB + Math.min(n - c.fromA, c.toB - c.fromB)
      shift = c.toB - c.toA
    }
    return n + shift
  }
  return (pos: number) => {
    // How many characters come before the cursor.
    let lo = 0
    let hi = a.at.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (a.at[mid] < pos) lo = mid + 1
      else hi = mid
    }
    const n = counted(lo)
    // Right after a character, with a space or the end next: it stays after that character.
    const endOfWord =
      pos > 0 && /\S/.test(before[pos - 1]) && (pos === before.length || /\s/.test(before[pos]))
    if (endOfWord) return n ? b.at[n - 1] + 1 : 0
    return n < b.at.length ? b.at[n] : after.length
  }
}

/**
 * Replace each selected range (or the whole note) with `run` of its text, as one edit. `line`
 * is the note's line the text starts on. The cursor stays where it was in the text, and a
 * selection stays around what replaced it.
 */
export async function applyToText(
  view: EditorView,
  run: (text: string, indent: string, line: number) => string | Promise<string>,
): Promise<void> {
  const { state } = view
  const ranges = state.selection.ranges.filter((r) => !r.empty)
  const indent = state.facet(indentUnit)
  const targets = ranges.length
    ? ranges.map((r) => ({ from: r.from, to: r.to }))
    : [{ from: 0, to: state.doc.length }]
  const [results, merge] = await Promise.all([
    Promise.all(
      targets.map(async (r) => {
        const text = state.doc.sliceString(r.from, r.to)
        return { ...r, text, insert: await run(text, indent, state.doc.lineAt(r.from).number) }
      }),
    ),
    // Lines the cursor up with the new text; should it fail to load, the cursor lands close.
    ranges.length ? null : import('@codemirror/merge').catch(() => null),
  ])
  // The note changed while a lazy load was in flight: don't apply stale offsets.
  if (view.state.doc !== state.doc) return
  // Only what differs is replaced, still as one step to undo.
  const changes = state.changes(results.map(smallestChange))
  let selection: EditorSelection
  if (ranges.length) {
    selection = EditorSelection.create(
      state.selection.ranges.map((r) => {
        const done = results.find((t) => t.from === r.from && t.to === r.to)
        if (r.empty || !done) return r.map(changes)
        const from = changes.mapPos(r.from, -1)
        const to = from + done.insert.length
        return r.head < r.anchor ? EditorSelection.range(to, from) : EditorSelection.range(from, to)
      }),
      state.selection.mainIndex,
    )
  } else {
    const place = cursorPlacer(results[0].text, results[0].insert, merge?.diff ?? null)
    selection = EditorSelection.create(
      state.selection.ranges.map((r) => EditorSelection.cursor(place(r.head))),
      state.selection.mainIndex,
    )
  }
  view.dispatch({ changes, selection, userEvent: 'input.transform', scrollIntoView: true })
  view.focus()
}

/** applyTransform for menus and commands: problems become a toast, never an exception. */
export async function runTransform(view: EditorView, id: TransformId): Promise<void> {
  try {
    await applyTransform(view, id)
  } catch (e) {
    const { toast } = await import('../../ui/toast')
    // Anything else is most likely its library not downloading (YAML's).
    toast(
      e instanceof TransformError
        ? e.message
        : `Couldn’t run ${TRANSFORMS[id].label}. Check your connection, then try again.`,
      { tone: 'warn' },
    )
  }
}

import type { ChangeSpec } from '@codemirror/state'

/** What changes from `before` to `after`: the range between their shared start and end. */
export interface TextEdit {
  from: number
  to: number
  insert: string
}

/** The one edit from `before` to `after`: just what lies between their shared start and end. */
export function textEdit(before: string, after: string): TextEdit | null {
  if (before === after) return null
  const most = Math.min(before.length, after.length)
  let start = 0
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start++
  let end = 0
  while (
    end < most - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  )
    end++
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) }
}

/** `textEdit` as a CodeMirror change. */
export function smallestEdit(before: string, after: string): ChangeSpec | null {
  return textEdit(before, after)
}

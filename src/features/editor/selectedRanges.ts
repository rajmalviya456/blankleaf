/**
 * Every range of a note's selection while it has more than one (Cmd+D, Alt+drag), so the status
 * bar counts all of what's selected. The session keeps only the main range (it's saved, and the
 * cursor comes back to it); these aren't saved anywhere.
 */
import type { EditorSelection } from '@codemirror/state'
import { useMemo } from 'react'
import { createStore, useStore } from 'zustand'
import { useAppStore } from '../../store/store'

type Span = readonly [anchor: number, head: number]

interface Ranges {
  /** The main range they were taken with: the session's own, unless something else moved it. */
  main: Span
  /** The ranges with text in them. */
  ranges: readonly Span[]
}

const selectedRanges = createStore<Record<string, Ranges | undefined>>()(() => ({}))

const same = (a: readonly Span[], b: readonly Span[]) =>
  a.length === b.length && a.every((r, i) => r[0] === b[i][0] && r[1] === b[i][1])

/** Called as the note's editor selection changes. */
export function rememberRanges(noteId: string, selection: EditorSelection): void {
  const was = selectedRanges.getState()[noteId]
  const ranges =
    selection.ranges.length > 1
      ? selection.ranges.filter((r) => !r.empty).map((r): Span => [r.anchor, r.head])
      : []
  if (!ranges.length) {
    if (was) selectedRanges.setState({ [noteId]: undefined })
    return
  }
  const main: Span = [selection.main.anchor, selection.main.head]
  if (!was || !same([was.main], [main]) || !same(was.ranges, ranges))
    selectedRanges.setState({ [noteId]: { main, ranges } })
}

/** What's selected in the note, as [anchor, head] ranges: every one, or the session's one. */
export function useSelectedRanges(noteId: string): readonly Span[] {
  const head = useAppStore((s) => s.session.perTab[noteId]?.head ?? 0)
  const anchor = useAppStore((s) => s.session.perTab[noteId]?.anchor ?? head)
  const many = useStore(selectedRanges, (s) => s[noteId])
  return useMemo(
    (): readonly Span[] =>
      many && many.main[0] === anchor && many.main[1] === head ? many.ranges : [[anchor, head]],
    [many, anchor, head],
  )
}

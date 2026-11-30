import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../../db/db'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { backlinks } from '../../domain/links'
import type { Note } from '../../domain/types'
import { LinkedFromMenu } from '../../features/links/LinkedFrom'
import { CommandPalette } from '../../features/palette/CommandPalette'
import { SampleHint } from '../../features/sample/SampleHint'
import { DropStaleTagFilter } from '../../features/sidebar/NotesList'
import { startPersistence } from '../../store/persistence'
import { liveNotesSorted } from '../../store/selectors'
import { createAppStore, initStore } from '../../store/store'
import { Rail } from './Rail'

vi.mock('../../store/selectors', async (real) => {
  const mod = await real<typeof import('../../store/selectors')>()
  return { ...mod, liveNotesSorted: vi.fn(mod.liveNotesSorted) }
})
vi.mock('../../domain/links', async (real) => {
  const mod = await real<typeof import('../../domain/links')>()
  return { ...mod, backlinks: vi.fn(mod.backlinks) }
})

const db = openDb(`scans-${Math.random()}`)
afterEach(() => vi.restoreAllMocks())

/** 5,000 notes, a few linking to the first and a few in Trash, and the first one open. */
function setup() {
  const notes: Record<string, Note> = {}
  for (let i = 0; i < 5000; i++) {
    const note = { ...newNoteDraft(1000 + i, DEFAULT_SETTINGS, `n${i}`), content: `Note ${i}` }
    if (i % 1000 === 1) note.content = `Note ${i} links to [[Note 0]]`
    if (i % 1000 === 2) note.deletedAt = 5000
    notes[note.id] = note
  }
  const store = initStore(createAppStore({ notes }))
  const s = () => store.getState()
  s().openNote('n0')
  s().setUi({ tagFilter: null })
  const p = startPersistence(store, db, { contentDelay: 60_000, sessionDelay: 60_000 })
  render(
    <>
      <Rail />
      <SampleHint noteId="n0" />
      <LinkedFromMenu noteId="n0" />
      <CommandPalette />
      <DropStaleTagFilter />
    </>,
  )
  // The palette, once opened, stays on the page closed.
  act(() => s().setUi({ paletteOpen: true }))
  act(() => s().setUi({ paletteOpen: false }))
  return { s, p }
}

/** Calls that list every note: Object.values, keys or entries of the notes themselves. */
function watchScans() {
  const seen: string[] = []
  for (const name of ['values', 'keys', 'entries'] as const) {
    const real = Object[name] as (o: object) => unknown
    vi.spyOn(Object, name).mockImplementation(((o: object) => {
      if (typeof o === 'object' && o && 'n0' in o && 'n4999' in o) seen.push(name)
      return real(o)
    }) as never)
  }
  return seen
}

describe('A keystroke with 5,000 notes', () => {
  it('lists no notes in parts that are closed or show only a mark or a count', () => {
    const { s, p } = setup()
    expect(screen.getByRole('button', { name: 'Linked from 5 notes' })).toBeInTheDocument()
    vi.mocked(liveNotesSorted).mockClear()
    vi.mocked(backlinks).mockClear()
    const scans = watchScans()
    const before = performance.now()
    act(() => s().updateContent('n4000', 'Note 4000 and a word'))
    const took = performance.now() - before
    expect(scans).toEqual([])
    expect(liveNotesSorted).not.toHaveBeenCalled()
    // Backlinks are worked out among the notes with links in them, not every note.
    for (const [notes] of vi.mocked(backlinks).mock.calls)
      expect(Object.keys(notes).length).toBeLessThan(50)
    // Generous (it takes about 7ms alone): a machine running every test at once is slow.
    expect(took).toBeLessThan(250)
    // Still right: a new link counts, Trash still has a mark.
    act(() => s().updateContent('n4000', 'Now [[Note 0]] too'))
    expect(screen.getByRole('button', { name: 'Linked from 6 notes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Trash' }).querySelector('span')).not.toBeNull()
    p.stop()
  })

  it('moving the cursor lists nothing at all', () => {
    const { s, p } = setup()
    vi.mocked(liveNotesSorted).mockClear()
    vi.mocked(backlinks).mockClear()
    const scans = watchScans()
    act(() => s().setViewState('n0', { anchor: 3, head: 3 }))
    expect(scans).toEqual([])
    expect(liveNotesSorted).not.toHaveBeenCalled()
    expect(backlinks).not.toHaveBeenCalled()
    p.stop()
  })
})

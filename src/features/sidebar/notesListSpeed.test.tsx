import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from '../../app/layout/SidePanel'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { relativeTime } from '../../lib/relativeTime'
import { createAppStore, initStore } from '../../store/store'

// Each row shows when its note was edited: a call here is a row drawn.
vi.mock('../../lib/relativeTime', async (real) => {
  const mod = await real<typeof import('../../lib/relativeTime')>()
  return { relativeTime: vi.fn(mod.relativeTime) }
})
const drawn = vi.mocked(relativeTime)

afterEach(() => drawn.mockClear())

/** `count` notes, the last one edited most recently (so it heads the list). */
function setup(count: number) {
  const notes: Record<string, Note> = {}
  for (let i = 0; i < count; i++) {
    const note = { ...newNoteDraft(1000 + i, DEFAULT_SETTINGS, `n${i}`), content: `Note ${i}` }
    notes[note.id] = { ...note, editedAt: 1000 + i }
  }
  const store = initStore(createAppStore({ notes }))
  const s = () => store.getState()
  act(() => s().setSidebar({ open: true, panel: 'notes' }))
  render(<SidePanel />)
  const list = () => screen.getByRole('list', { name: 'Notes' })
  return { s, list }
}

describe('Notes list with many notes', () => {
  it('a keystroke in a note redraws only that note’s row', () => {
    const { s, list } = setup(1000)
    drawn.mockClear()
    // Typing in the newest note: it stays at the top.
    act(() => s().updateContent('n999', 'Note 999 and more'))
    expect(drawn.mock.calls.length).toBeLessThanOrEqual(2)
    expect(within(list()).getByText('Note 999 and more')).toBeInTheDocument()
  })

  it('opens a long list showing its first rows, and the rest as it scrolls', () => {
    const { list } = setup(5000)
    const rows = () => within(list()).getAllByRole('listitem')
    const first = rows().length
    expect(first).toBeLessThan(200)
    // Screen readers still hear how many notes there are, and where each row is among them.
    expect(rows()[0]).toHaveAttribute('aria-setsize', '5000')
    expect(rows()[0]).toHaveAttribute('aria-posinset', '1')
    // Scrolled near the end of what's there: more rows come.
    const ul = list()
    Object.defineProperty(ul, 'scrollHeight', { configurable: true, value: 4000 })
    Object.defineProperty(ul, 'clientHeight', { configurable: true, value: 800 })
    ul.scrollTop = 3000
    fireEvent.scroll(ul)
    expect(rows().length).toBeGreaterThan(first)
  })

  it('more rows come as the keyboard nears the last one shown', () => {
    const { list } = setup(5000)
    const rows = () => within(list()).getAllByRole('listitem')
    const first = rows().length
    act(() => rows()[first - 2].querySelector('button')!.focus())
    expect(rows().length).toBeGreaterThan(first)
  })

  it('a short list shows every note, without counts on its rows', () => {
    const { list } = setup(20)
    const rows = within(list()).getAllByRole('listitem')
    expect(rows).toHaveLength(20)
    expect(rows[0]).not.toHaveAttribute('aria-setsize')
  })
})

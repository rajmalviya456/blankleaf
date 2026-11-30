import { act, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { searchAll } from './search'
import { SearchPanel } from './SearchPanel'

vi.mock('./search', async (real) => {
  const mod = await real<typeof import('./search')>()
  return { ...mod, searchAll: vi.fn(mod.searchAll) }
})

afterEach(() => vi.restoreAllMocks())

/** 1,000 notes of about 5 KB, each with the word searched for, and "needle" in the box. */
async function setup() {
  const words = 'café needle and some more words to fill the note up. '.repeat(100)
  const notes: Record<string, Note> = {}
  for (let i = 0; i < 1000; i++) {
    const note = newNoteDraft(1000 + i, DEFAULT_SETTINGS, `n${i}`)
    notes[note.id] = { ...note, content: `Note ${i}\n${words}` }
  }
  const store = initStore(createAppStore({ notes }))
  const s = () => store.getState()
  s().setUi({ searchQuery: 'needle' })
  render(<SearchPanel />)
  await screen.findByText('Showing the first 50 of 1000. Add a word to narrow it down.')
  return { s }
}

/**
 * Whole texts folded for search: a note's content, not a title, the query, or the 1 KB pieces
 * read to find where a match is.
 */
function watchFolding() {
  const real = String.prototype.normalize
  const folded: number[] = []
  vi.spyOn(String.prototype, 'normalize').mockImplementation(function (
    this: string,
    form?: string,
  ) {
    if (this.length > 2000) folded.push(this.length)
    return real.call(this, form)
  } as never)
  return folded
}

describe('Search showing results while a note is typed in', () => {
  it('searches again once typing pauses, folding only the note typed in', async () => {
    const { s } = await setup()
    vi.mocked(searchAll).mockClear()
    const folded = watchFolding()
    act(() => s().updateContent('n0', `${s().notes.n0.content} a`))
    act(() => s().updateContent('n0', `${s().notes.n0.content}b`))
    act(() => s().updateContent('n0', `${s().notes.n0.content}c`))
    // Not at each keystroke…
    expect(searchAll).not.toHaveBeenCalled()
    // …but once typing stops, with the latest text, folded once.
    act(() => s().updateContent('n0', `Note 0 renamed\n${s().notes.n0.content}`))
    await waitFor(() => expect(searchAll).toHaveBeenCalledTimes(1))
    expect(folded).toHaveLength(1)
    const list = screen.getByRole('list', { name: 'Search results' })
    expect(await within(list).findByRole('button', { name: /^Note 0 renamed,/ })).toBeVisible()
  })

  it('a new search reads the notes as they are now', async () => {
    const { s } = await setup()
    act(() => {
      s().updateContent('n5', 'Note 5\nthe word haystack')
      s().setUi({ searchQuery: 'haystack' })
    })
    expect(await screen.findByRole('button', { name: /^Note 5,/ })).toBeInTheDocument()
  })
})

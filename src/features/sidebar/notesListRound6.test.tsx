import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { Rail } from '../../app/layout/Rail'
import { SidePanel } from '../../app/layout/SidePanel'
import { DEFAULT_SETTINGS, newNoteDraft, WELCOME_CONTENT } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { DropStaleTagFilter } from './NotesList'
import { searchNotes } from './search'

afterEach(() => toastStore.getState().clear())

/** The rail and side panel, with notes made oldest first (so the list shows them newest first). */
function setup(notes: Partial<Note>[] = []) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const ids = notes.map((n, i) => s().newNote({ updatedAt: 1000 + i, ...n }))
  render(
    <>
      <Rail />
      <SidePanel />
      {/* As the app mounts it, beside the layout. */}
      <DropStaleTagFilter />
    </>,
  )
  const list = () => screen.getByRole('list', { name: 'Notes' })
  const row = (title: string) =>
    within(list())
      .getAllByRole('button')
      .find((b) => b.querySelector('.text-fg')?.textContent === title)!
  return { s, ids, list, row, user: userEvent.setup() }
}

describe('Delete held down on a note row', () => {
  it('moves one note to Trash, not one per key repeat', async () => {
    const { s, ids, row, user } = setup([
      { content: 'one' },
      { content: 'two' },
      { content: 'three' },
      { content: 'four' },
    ])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    act(() => row('four').focus())
    fireEvent.keyDown(document.activeElement!, { key: 'Delete' })
    for (let i = 0; i < 5; i++)
      fireEvent.keyDown(document.activeElement!, { key: 'Delete', repeat: true })
    expect(ids.filter((id) => s().notes[id].deletedAt !== null)).toEqual([ids[3]])
    expect(toastStore.getState().toasts).toHaveLength(1)
    expect(row('three')).toHaveFocus()
  })
})

describe('the line under a note’s title', () => {
  const sub = (row: HTMLElement) => row.querySelector('span.block.text-fg-faint')?.textContent

  it('is the first line of a note with its own title (renamed, or named after a file)', async () => {
    const { row, user } = setup([
      { title: 'Trip', content: 'Pack the bags\nBook a taxi' },
      { title: 'Groceries', content: '# Groceries\n- milk\n- eggs' },
    ])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    expect(sub(row('Trip'))).toBe('Pack the bags')
    // A first line that only says the name again is skipped.
    expect(sub(row('Groceries'))).toBe('milk')
  })

  it('doesn’t repeat the title of a note that starts with a code fence', async () => {
    const { row, user } = setup([{ content: '```js\nconst a = 1\nconsole.log(a)\n```' }])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    expect(sub(row('const a = 1'))).toBe('console.log(a)')
  })

  it('shows plain words, as the preview does, skipping lines that have none', async () => {
    const { row, user } = setup([
      { content: WELCOME_CONTENT, mode: 'markdown', language: 'markdown' },
      { content: '- [ ] fake\n---\n| --- |\n> **Call** the _plumber_' },
    ])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    expect(sub(row('Welcome to Blankleaf'))).toMatch(/^This is a sample note\. Change anything/)
    expect(sub(row('fake'))).toBe('Call the plumber')
  })
})

describe('search result snippets', () => {
  const note = (content: string, patch: Partial<Note> = {}): Note => ({
    ...newNoteDraft(1000, DEFAULT_SETTINGS),
    content,
    ...patch,
  })

  it('show plain words around the match, as the preview does', () => {
    const [hit] = searchNotes([note(WELCOME_CONTENT, { mode: 'markdown' })], 'sample')
    expect(hit.snippet).toMatch(/^Welcome to Blankleaf This is a sample note\. Change anything/)
    expect(hit.snippet).not.toMatch(/[#*]/)
    expect(hit.snippet.slice(...hit.matchRanges[0])).toBe('sample')
  })

  it('never cut an emoji in two', () => {
    for (let shift = 0; shift < 4; shift++) {
      const content = 'a'.repeat(shift) + '😀'.repeat(100) + 'needle' + '😀'.repeat(100)
      const [hit] = searchNotes([note(content)], 'needle')
      expect(hit.snippet.isWellFormed()).toBe(true)
      expect(hit.snippet.slice(...hit.matchRanges[0])).toBe('needle')
    }
  })
})

describe('focus when a row or the panel goes away', () => {
  const three = [{ content: 'one' }, { content: 'two' }, { content: 'three' }]

  it('the trash button on a row hands focus to the next row', async () => {
    const { row, user } = setup(three)
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    await user.click(screen.getByRole('button', { name: 'Move “two” to Trash' }))
    expect(row('one')).toHaveFocus()
    // The last row hands it to the one before.
    await user.click(screen.getByRole('button', { name: 'Move “one” to Trash' }))
    expect(row('three')).toHaveFocus()
  })

  it('Delete on the only row leaves focus on the list, not the page', async () => {
    const { list, row, user } = setup([{ content: 'only' }])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    act(() => row('only').focus())
    await user.keyboard('{Delete}')
    expect(list()).toHaveFocus()
  })

  it('Move to Trash in a row’s menu (touch) hands focus to the next row, not a ⋯ that’s gone', async () => {
    const media = stubMedia({ touch: true })
    try {
      const { row, user } = setup(three)
      await user.click(screen.getByRole('button', { name: 'Notes' }))
      await user.click(screen.getByRole('button', { name: 'Actions for two' }))
      await user.click(await screen.findByRole('menuitem', { name: 'Move to Trash' }))
      await waitFor(() => expect(row('one')).toHaveFocus())
    } finally {
      media.restore()
    }
  })

  it('Delete on the open note’s row leaves focus on the next row, so the next press trashes that note', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const ids = ['one words', 'two words', 'three words'].map((content, i) =>
      s().newNote({ content, updatedAt: 1000 + i }),
    )
    s().setSidebar({ open: true, panel: 'notes' })
    render(<App />)
    const user = userEvent.setup()
    const list = screen.getByRole('list', { name: 'Notes' })
    const row = (title: string) => within(list).getByText(title).closest('button')!
    expect(s().session.activeTabId).toBe(ids[2])
    act(() => row('three words').focus())
    await user.keyboard('{Delete}')
    // The next note opens in its place, and leaves the focus on the list.
    expect(s().session.activeTabId).toBe(ids[1])
    expect(row('two words')).toHaveFocus()
    await user.keyboard('{Delete}')
    expect(s().notes[ids[1]]).toMatchObject({ content: 'two words', deletedAt: expect.any(Number) })
    expect(row('one words')).toHaveFocus()
  })

  it('Ctrl+B from inside the panel puts the cursor back in the note', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    s().newNote({ content: 'first note' })
    s().setSidebar({ open: true, panel: 'notes' })
    render(<App />)
    const list = screen.getByRole('list', { name: 'Notes' })
    act(() => within(list).getAllByRole('button')[0].focus())
    fireEvent.keyDown(document.activeElement!, { code: 'KeyB', key: 'b', ctrlKey: true })
    expect(s().session.sidebar.open).toBe(false)
    expect(document.querySelector('.cm-content')).toHaveFocus()
  })
})

describe('a tag filter whose tag is gone', () => {
  const notes = [
    { content: 'report', tags: ['work'] },
    { content: 'groceries' },
    { content: 'loose' },
  ]
  const chip = () =>
    within(screen.getByRole('group', { name: 'Filter by tag' })).getByRole('button', {
      name: 'work, 1 note',
    })

  it('is dropped, so tagging another note later doesn’t narrow the list again', async () => {
    const { s, ids, list, user } = setup(notes)
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    await user.click(chip())
    expect(within(list()).getAllByRole('listitem')).toHaveLength(1)
    act(() => s().setNoteTags(ids[0], []))
    act(() => s().setNoteTags(ids[1], ['work']))
    expect(s().ui.tagFilter).toBeNull()
    expect(within(list()).getAllByRole('listitem')).toHaveLength(3)
    expect(chip()).toHaveAttribute('aria-pressed', 'false')
  })

  it('is dropped while the panel is closed, too', async () => {
    const { s, ids, list, user } = setup(notes)
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    await user.click(chip())
    act(() => s().setSidebar({ open: false }))
    act(() => s().setNoteTags(ids[0], []))
    act(() => s().setNoteTags(ids[1], ['work']))
    act(() => s().setSidebar({ open: true }))
    expect(within(list()).getAllByRole('listitem')).toHaveLength(3)
    expect(chip()).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('Trash wording', () => {
  const DAY = 86_400_000

  it('says how long ago in words, and gives the date once it’s over a week', async () => {
    const now = Date.now()
    const { s } = setup([
      { content: 'last week', deletedAt: now - 10 * DAY },
      { content: 'this week', deletedAt: now - 3 * DAY },
      { content: 'yesterday', deletedAt: now - 1 * DAY - 60_000 },
      { content: 'an hour ago', deletedAt: now - 2 * 3_600_000 },
      { content: 'just now', deletedAt: now },
    ])
    act(() => s().setSidebar({ open: true, panel: 'trash' }))
    const rows = within(await screen.findByRole('list', { name: 'Trashed notes' })).getAllByRole(
      'listitem',
    )
    const when = rows.map((r) => r.textContent!.match(/Deleted .*/)![0])
    const date = new Date(now - 10 * DAY).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(new Date(now - 10 * DAY).getFullYear() === new Date(now).getFullYear()
        ? {}
        : { year: 'numeric' }),
    })
    expect(when).toEqual([
      'Deleted just now',
      'Deleted 2 hours ago',
      'Deleted 1 day ago',
      'Deleted 3 days ago',
      `Deleted ${date}`,
    ])
  })

  it('counts one note as “1 note” when asking to empty the Trash', async () => {
    const { s, user } = setup([{ content: 'only one', deletedAt: Date.now() }])
    act(() => s().setSidebar({ open: true, panel: 'trash' }))
    await user.click(await screen.findByRole('button', { name: 'Empty Trash' }))
    expect(await screen.findByRole('alertdialog')).toHaveAccessibleName('Empty Trash (1 note)?')
  })
})

describe('the notes list with every note in Trash', () => {
  it('says so, not “No notes yet.”, and offers to show the Trash', async () => {
    const { s, ids, user } = setup([{ content: 'one' }, { content: 'two' }])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    act(() => ids.forEach((id) => s().trashNote(id)))
    expect(screen.queryByText('No notes yet.')).toBeNull()
    expect(screen.getByText('All your notes are in Trash.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show Trash' }))
    expect(s().session.sidebar).toMatchObject({ open: true, panel: 'trash' })
    // The button goes as the Trash shows: its list takes the focus.
    const trash = await screen.findByRole('list', { name: 'Trashed notes' })
    await waitFor(() => expect(trash).toHaveFocus())
  })

  it('with nothing in Trash either, there are no notes yet', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    expect(screen.getByText('No notes yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show Trash' })).toBeNull()
  })
})

describe('Trash on a touch screen 640px or wider (a tablet)', () => {
  it('Empty Trash and the question it asks have 44px buttons, as Restore does', async () => {
    const media = stubMedia({ touch: true })
    try {
      const { s, user } = setup([{ content: 'old', deletedAt: Date.now() }])
      act(() => s().setSidebar({ open: true, panel: 'trash' }))
      expect(await screen.findByRole('button', { name: 'Restore old' })).toHaveClass('size-11')
      const empty = screen.getByRole('button', { name: 'Empty Trash' })
      expect(empty).toHaveClass('min-h-11')
      await user.click(empty)
      const ask = await screen.findByRole('alertdialog')
      for (const name of ['Cancel', 'Empty Trash'])
        expect(within(ask).getByRole('button', { name })).toHaveClass('min-h-11')
    } finally {
      media.restore()
    }
  })

  it('with a mouse, they stay small', async () => {
    const { s, user } = setup([{ content: 'old', deletedAt: Date.now() }])
    act(() => s().setSidebar({ open: true, panel: 'trash' }))
    const empty = await screen.findByRole('button', { name: 'Empty Trash' })
    expect(empty).not.toHaveClass('min-h-11')
    await user.click(empty)
    const ask = await screen.findByRole('alertdialog')
    for (const name of ['Cancel', 'Empty Trash'])
      expect(within(ask).getByRole('button', { name })).not.toHaveClass('min-h-11')
  })
})

/** A touch laptop: the main pointer is a trackpad or mouse, but there's a touch screen too. */
function touchLaptop() {
  const stubbed = window.matchMedia
  window.matchMedia = ((q: string) =>
    ({
      matches: q === '(any-pointer: coarse)',
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia
  return () => void (window.matchMedia = stubbed)
}

describe('note rows on a laptop with a touch screen', () => {
  it('get the ⋯ menu, not a hover-only trash button a finger can’t see', async () => {
    const restore = touchLaptop()
    try {
      const { user } = setup([{ content: 'alpha' }])
      await user.click(screen.getByRole('button', { name: 'Notes' }))
      expect(screen.getByRole('button', { name: 'Actions for alpha' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Move “alpha” to Trash' })).toBeNull()
    } finally {
      restore()
    }
  })

  it('a mouse held on a row opens the note, not its menu (a right-click opens that)', async () => {
    const restore = touchLaptop()
    try {
      const { s, ids, row, user } = setup([{ content: 'alpha' }, { content: 'beta' }])
      await user.click(screen.getByRole('button', { name: 'Notes' }))
      vi.useFakeTimers()
      fireEvent.pointerDown(row('alpha'), { pointerType: 'mouse' })
      act(() => void vi.advanceTimersByTime(700))
      expect(screen.queryByRole('menu')).toBeNull()
      fireEvent.pointerUp(row('alpha'), { pointerType: 'mouse' })
      fireEvent.click(row('alpha'))
      expect(s().session.activeTabId).toBe(ids[0])
      fireEvent.contextMenu(row('beta'))
      expect(screen.getByRole('menu')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
      restore()
    }
  })

  it('with no touch screen, the trash button takes no click until hover or focus shows it', async () => {
    const { user } = setup([{ content: 'alpha' }])
    await user.click(screen.getByRole('button', { name: 'Notes' }))
    const trash = screen.getByRole('button', { name: 'Move “alpha” to Trash' })
    expect(trash).toHaveClass('opacity-0', 'pointer-events-none')
    expect(trash).toHaveClass(
      'group-hover:pointer-events-auto',
      'group-focus-within:pointer-events-auto',
    )
  })
})

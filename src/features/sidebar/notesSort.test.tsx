import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { mergeSettings } from '../../domain/defaults'
import { relativeTime } from '../../lib/relativeTime'
import { liveNotesSorted } from '../../store/selectors'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { NotesList } from './NotesList'
import { trashWithUndo } from './trashWithUndo'

function setup() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const add = (title: string, createdAt: number, updatedAt: number, pinned = false) =>
    s().newNote({ title, content: title, createdAt, updatedAt, pinned })
  add('banana', 1, 30)
  add('Apple', 3, 10)
  add('cherry 10', 2, 20)
  add('cherry 9', 0, 5)
  add('zebra', 4, 1, true)
  return { s }
}
const titles = (s: () => ReturnType<ReturnType<typeof createAppStore>['getState']>) =>
  liveNotesSorted(s()).map((n) => n.title)

describe('sorting the notes list', () => {
  it('defaults to last edited, pinned first', () => {
    const { s } = setup()
    expect(s().settings.notesSort).toBe('edited')
    expect(titles(s)).toEqual(['zebra', 'banana', 'cherry 10', 'Apple', 'cherry 9'])
  })

  it('sorts by name, ignoring case and reading numbers naturally', () => {
    const { s } = setup()
    act(() => s().updateSettings({ notesSort: 'title' }))
    expect(titles(s)).toEqual(['zebra', 'Apple', 'banana', 'cherry 9', 'cherry 10'])
  })

  it('sorts by date created, newest first', () => {
    const { s } = setup()
    act(() => s().updateSettings({ notesSort: 'created' }))
    expect(titles(s)).toEqual(['zebra', 'Apple', 'cherry 10', 'banana', 'cherry 9'])
  })

  it('an unknown saved value falls back to last edited', () => {
    expect(mergeSettings({ notesSort: 'nonsense' as never }).notesSort).toBe('edited')
  })

  it('can be changed from the list, and the choice is shown', async () => {
    const { s } = setup()
    const user = userEvent.setup()
    render(<NotesList />)
    await user.click(screen.getByRole('button', { name: 'Sort notes' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitemradio', { name: 'Last edited' })).toBeChecked()
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Name' }))
    expect(s().settings.notesSort).toBe('title')
    const rows = within(screen.getByRole('list', { name: 'Notes' })).getAllByRole('listitem')
    expect(rows[1]).toHaveTextContent('Apple')
  })
})

describe('the sort menu on a short screen', () => {
  it('fits the space it has and scrolls (a phone held sideways)', async () => {
    setup()
    const user = userEvent.setup()
    render(<NotesList />)
    await user.click(screen.getByRole('button', { name: 'Sort notes' }))
    expect(await screen.findByRole('menu')).toHaveClass(
      'max-h-[var(--radix-dropdown-menu-content-available-height)]',
      'overflow-y-auto',
    )
  })
})

describe('“Last edited” only follows changes to a note’s words', () => {
  afterEach(() => toastStore.getState().clear())
  const DAY = 86_400_000

  /** A month-old note under two newer ones, and the list's rows as [title, time]. */
  function setupOld() {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const ago = (days: number) => Date.now() - days * DAY
    const month = ago(30)
    const old = s().newNote({ content: 'Old plans', createdAt: month, updatedAt: month })
    s().newNote({ content: 'Last week', createdAt: ago(7), updatedAt: ago(7) })
    s().newNote({ content: 'Yesterday', createdAt: ago(1), updatedAt: ago(1) })
    render(<NotesList />)
    const rows = () =>
      within(screen.getByRole('list', { name: 'Notes' }))
        .getAllByRole('listitem')
        .map((li) => [
          li.querySelector('.text-fg')?.textContent,
          li.querySelector('.tabular-nums')?.textContent,
        ])
    return { s, old, month, rows }
  }

  it('Trash then Undo puts the note back in its place, with its old time', () => {
    const { s, old, month, rows } = setupOld()
    const before = rows()
    expect(before.map(([title]) => title)).toEqual(['Yesterday', 'Last week', 'Old plans'])
    expect(before[2]).toEqual(['Old plans', relativeTime(month)])
    act(() => trashWithUndo(old))
    act(() => toastStore.getState().toasts.at(-1)!.action!.run())
    expect(s().notes[old].deletedAt).toBeNull()
    expect(rows()).toEqual(before)
  })

  it('so do Restore from Trash, and a pin then unpin', () => {
    const { s, old, month, rows } = setupOld()
    const before = rows()
    act(() => s().trashNote(old))
    act(() => s().restoreNote(old))
    expect(rows()).toEqual(before)
    act(() => s().togglePin(old))
    // Pinned notes come first, still showing when they were last edited.
    expect(rows()[0]).toEqual(['Old plans', relativeTime(month)])
    act(() => s().togglePin(old))
    expect(rows()).toEqual(before)
  })

  it('typing in a note moves it to the top, edited just now', () => {
    const { s, old, rows } = setupOld()
    act(() => s().updateContent(old, 'Old plans, and a new idea'))
    expect(rows()[0]).toEqual(['Old plans, and a new idea', 'just now'])
  })
})

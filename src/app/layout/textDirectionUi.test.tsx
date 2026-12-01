/**
 * Right-to-left text a person wrote (a Hebrew title, an Arabic tag) reads in its own direction
 * wherever the app shows it, and is kept apart from the left-to-right words around it.
 */
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { OutlinePanel } from '../../features/outline/OutlinePanel'
import { CommandPalette } from '../../features/palette/CommandPalette'
import { NotesList } from '../../features/sidebar/NotesList'
import { SearchPanel } from '../../features/sidebar/SearchPanel'
import { TabBar } from '../../features/tabs/TabBar'
import { TagsDialog } from '../../features/tags/TagsDialog'
import { tagsStore } from '../../features/tags/tagsStore'
import { OutlineMenu } from '../../features/toolbar/OutlineMenu'

const TITLE = 'רשימת קניות'
const SNIPPET = 'חלב, לחם!'

function hebrewNote() {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ title: TITLE, content: SNIPPET })
  return { store, id }
}

describe('right-to-left text in the app’s lists and fields', () => {
  afterEach(() => act(() => tagsStore.getState().close()))

  it('the notes list gives a title and its snippet their own direction', () => {
    hebrewNote()
    render(<NotesList />)
    expect(screen.getByText(TITLE)).toHaveAttribute('dir', 'auto')
    expect(screen.getByText(SNIPPET)).toHaveAttribute('dir', 'auto')
  })

  it('a tab’s title, and the box that renames it, take their own direction', () => {
    const { store, id } = hebrewNote()
    render(<TabBar />)
    const tab = screen.getByRole('tab', { name: TITLE })
    expect(within(tab).getByText(TITLE)).toHaveAttribute('dir', 'auto')
    act(() => store.getState().setUi({ renamingId: id }))
    expect(screen.getByRole('textbox', { name: 'Rename note' })).toHaveAttribute('dir', 'auto')
  })

  it('the command palette’s note rows and its box take their own direction', async () => {
    const { store } = hebrewNote()
    render(<CommandPalette />)
    act(() => store.getState().setUi({ paletteOpen: true }))
    const box = await screen.findByRole('combobox')
    expect(box).toHaveAttribute('dir', 'auto')
    const option = await screen.findByRole('option', { name: TITLE })
    expect(within(option).getByText(TITLE)).toHaveAttribute('dir', 'auto')
  })

  it('outline headings take their own direction, beside the note and in the menu', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: `# ${TITLE}\n\n## ${SNIPPET}` })
    const { unmount } = render(<OutlinePanel noteId={id} />)
    expect(screen.getByRole('button', { name: SNIPPET })).toHaveAttribute('dir', 'auto')
    unmount()
    render(<OutlineMenu noteId={id} className="" />)
    await userEvent.click(screen.getByRole('button', { name: 'Outline' }))
    await screen.findAllByRole('menuitem')
    expect(screen.getByText(SNIPPET)).toHaveAttribute('dir', 'auto')
  })

  it('search: the box and each result’s title take their own direction', async () => {
    const { store } = hebrewNote()
    act(() => store.getState().setUi({ searchQuery: 'חלב' }))
    render(<SearchPanel />)
    expect(screen.getByRole('searchbox', { name: 'Search all notes' })).toHaveAttribute(
      'dir',
      'auto',
    )
    const results = screen.getByRole('list', { name: 'Search results' })
    expect(await within(results).findByText(TITLE)).toHaveAttribute('dir', 'auto')
  })

  it('tags: the field and each tag take their own direction', async () => {
    const { store, id } = hebrewNote()
    store.getState().setNoteTags(id, ['קניות'])
    render(<TagsDialog />)
    act(() => tagsStore.getState().open(id))
    expect(await screen.findByRole('textbox', { name: 'Add a tag' })).toHaveAttribute('dir', 'auto')
    const onNote = screen.getByRole('list', { name: 'Tags on this note' })
    expect(within(onNote).getByText('קניות')).toHaveAttribute('dir', 'auto')
  })
})

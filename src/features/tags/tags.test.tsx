import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import {
  addTag,
  cleanTags,
  normalizeTag,
  TAG_MAX_LENGTH,
  TAGS_PER_NOTE,
  tagCounts,
} from '../../domain/tags'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { parseBackup } from '../backup/backup'
import { phoneStore } from '../phone/phoneStore'
import { searchNotes } from '../sidebar/search'
import { NotesList } from '../sidebar/NotesList'
import { tagsStore } from './tagsStore'

let media: ReturnType<typeof stubMedia> | undefined
afterEach(() => {
  media?.restore()
  media = undefined
  act(() => tagsStore.getState().close())
  phoneStore.setState({ stack: [] })
  toastStore.getState().clear()
})

function setup() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const work = s().newNote({ title: 'Report', content: 'r', tags: ['Work', 'urgent'] })
  const home = s().newNote({ title: 'Groceries', content: 'g', tags: ['home'] })
  const none = s().newNote({ title: 'Loose', content: 'l' })
  return { store, s, work, home, none }
}

describe('tag rules', () => {
  it('tidies tags', () => {
    expect(normalizeTag('  ##Big   idea ')).toBe('Big idea')
    expect(normalizeTag('#')).toBe('')
    expect(normalizeTag('x'.repeat(99))).toHaveLength(TAG_MAX_LENGTH)
    // Never half an emoji at the cut.
    expect(normalizeTag('a'.repeat(TAG_MAX_LENGTH - 1) + '😀')).toBe('a'.repeat(TAG_MAX_LENGTH - 1))
  })

  it('ignores duplicates in any case, and stops at the limit', () => {
    expect(addTag(['Work'], 'work')).toEqual(['Work'])
    const full = Array.from({ length: TAGS_PER_NOTE }, (_, i) => `t${i}`)
    expect(addTag(full, 'more')).toHaveLength(TAGS_PER_NOTE)
  })

  it('counts tags across notes, ignoring case', () => {
    expect(tagCounts([{ tags: ['b', 'A'] }, { tags: ['a'] }, {}])).toEqual([
      { tag: 'A', count: 2 },
      { tag: 'b', count: 1 },
    ])
  })

  it('cleans tags from untrusted files', () => {
    expect(cleanTags(['ok', 7, null, '  ', 'OK'])).toEqual(['ok'])
    expect(cleanTags('nope')).toEqual([])
  })
})

describe('tags on notes', () => {
  it('survive duplicating and backups', () => {
    const { s, work } = setup()
    const copy = s().duplicateNote(work)
    expect(s().notes[copy].tags).toEqual(['Work', 'urgent'])
    const b = parseBackup(
      JSON.stringify({
        app: 'blankleaf',
        schemaVersion: 1,
        notes: [
          { id: 'a', content: 'x', tags: ['one', 5] },
          { id: 'b', content: 'y' },
        ],
      }),
    )
    expect(b.notes.map((n) => n.tags)).toEqual([['one'], undefined])
  })

  it('can be found by searching, with or without #', () => {
    const { s, work } = setup()
    const notes = Object.values(s().notes)
    expect(searchNotes(notes, 'urgent').map((r) => r.id)).toEqual([work])
    expect(searchNotes(notes, '#work').map((r) => r.id)).toEqual([work])
  })

  it('filter the notes list, and clear when the tag goes away', async () => {
    const { s, home } = setup()
    const user = userEvent.setup()
    render(<NotesList />)
    const list = screen.getByRole('list', { name: 'Notes' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    const filter = screen.getByRole('group', { name: 'Filter by tag' })
    await user.click(within(filter).getByRole('button', { name: 'home, 1 note' }))
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(within(list).getByText('Groceries')).toBeInTheDocument()
    expect(within(filter).getByRole('button', { name: 'home, 1 note' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    act(() => s().setNoteTags(home, []))
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
  })

  it('show nothing extra when no note has tags', () => {
    initStore(createAppStore()).getState().newNote({ title: 'Plain', content: 'p' })
    render(<NotesList />)
    expect(screen.queryByRole('group', { name: 'Filter by tag' })).toBeNull()
  })
})

describe('a tag filter whose tag is gone, with no notes list showing', () => {
  it.each([
    ['on a phone, the Library closed', { phone: true, touch: true }, false],
    ['in zen mode', { phone: false, touch: false }, true],
  ])('is dropped %s', (_, flags, zen) => {
    media = stubMedia(flags)
    const { s, work, home } = setup()
    if (zen) act(() => s().toggleZen())
    render(<App />)
    act(() => s().setUi({ tagFilter: 'home' }))
    act(() => s().setNoteTags(home, []))
    expect(s().ui.tagFilter).toBeNull()
    // Used again later, the tag doesn't narrow the list by itself.
    act(() => s().setNoteTags(work, ['Work', 'home']))
    expect(s().ui.tagFilter).toBeNull()
  })
})

describe('the tag row above the notes list', () => {
  const row = () => screen.getByRole('group', { name: 'Filter by tag' })
  /** jsdom has no layout: give the row a width, a scroll width and a scroll position. */
  function layOut(scrollWidth: number, clientWidth = 240) {
    let left = 0
    Object.defineProperties(row(), {
      scrollWidth: { configurable: true, value: scrollWidth },
      clientWidth: { configurable: true, value: clientWidth },
      scrollLeft: {
        configurable: true,
        get: () => left,
        set: (v: number) => (left = Math.min(Math.max(v, 0), scrollWidth - clientWidth)),
      },
    })
  }
  /** Eight tagged notes, tagged after the list showed (as when tagging with the panel open). */
  function eightTags() {
    const store = initStore(createAppStore())
    const names = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta']
    const ids = names.map((t) => store.getState().newNote({ content: t }))
    render(<NotesList />)
    act(() => ids.forEach((id, i) => store.getState().setNoteTags(id, [names[i]])))
  }

  it('scrolls sideways with a plain mouse wheel, and fades where there’s more', () => {
    eightTags()
    layOut(900)
    fireEvent.scroll(row())
    expect(row()).toHaveAttribute('data-fade', 'end')
    // Handled here, so nothing else scrolls as well.
    expect(fireEvent.wheel(row(), { deltaY: 100 })).toBe(false)
    expect(row().scrollLeft).toBe(100)
    fireEvent.scroll(row())
    expect(row()).toHaveAttribute('data-fade', 'both')
    fireEvent.wheel(row(), { deltaY: -40 })
    expect(row().scrollLeft).toBe(60)
    // A wheel that counts in lines goes about as far as one counting in pixels.
    fireEvent.wheel(row(), { deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE })
    expect(row().scrollLeft).toBeGreaterThan(100)
  })

  it('leaves sideways scrolling, Shift or Ctrl with the wheel, and a row that fits alone', () => {
    eightTags()
    layOut(900)
    expect(fireEvent.wheel(row(), { deltaX: 80, deltaY: 10 })).toBe(true)
    expect(fireEvent.wheel(row(), { deltaY: 100, shiftKey: true })).toBe(true)
    expect(fireEvent.wheel(row(), { deltaY: 100, ctrlKey: true })).toBe(true)
    expect(row().scrollLeft).toBe(0)
    layOut(240)
    expect(fireEvent.wheel(row(), { deltaY: 100 })).toBe(true)
    fireEvent.scroll(row())
    expect(row()).not.toHaveAttribute('data-fade')
  })
})

describe('tag controls on a touch screen', () => {
  it.each([
    ['a touch laptop or tablet', true],
    ['a mouse', false],
  ])('are 44px on %s, and as they were with a mouse', async (_, touch) => {
    media = stubMedia({ touch })
    const { s, work } = setup()
    s().setSidebar({ open: true, panel: 'notes' })
    render(<App />)
    const chip = within(screen.getByRole('group', { name: 'Filter by tag' })).getByRole('button', {
      name: 'home, 1 note',
    })
    act(() => tagsStore.getState().open(work))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const remove = within(dialog).getByRole('button', { name: 'Remove tag Work' })
    const suggestion = within(dialog).getByRole('button', { name: 'Add tag home' })
    if (touch) {
      expect(remove).toHaveClass('size-11')
      expect(suggestion).toHaveClass('min-h-11', 'min-w-11')
      expect(chip).toHaveClass('min-h-11', 'min-w-11')
    } else {
      expect(remove).toHaveClass('size-5')
      expect(remove).not.toHaveClass('size-11')
      expect(suggestion).not.toHaveClass('min-h-11')
      expect(chip).toHaveClass('py-0.5', 'text-ui-11.5')
      expect(chip).not.toHaveClass('min-h-11')
    }
  })
})

describe.each([
  ['laptop', false],
  ['phone', true],
])('editing tags (%s)', (_, phone) => {
  it('adds with Enter or comma, suggests existing tags, and removes', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'ideas{Enter}')
    await user.type(input, 'later,')
    expect(s().notes[none].tags).toEqual(['ideas', 'later'])
    expect(input).toHaveValue('')
    await user.click(within(dialog).getByRole('button', { name: 'Add tag home' }))
    expect(s().notes[none].tags).toEqual(['ideas', 'later', 'home'])
    await user.click(within(dialog).getByRole('button', { name: 'Remove tag later' }))
    expect(s().notes[none].tags).toEqual(['ideas', 'home'])
    await user.type(input, 'typed but not entered')
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(s().notes[none].tags).toContain('typed but not entered')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull())
  })

  it('splits phone-typed commas into separate tags', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    // An Android keyboard (whose comma key reports no key name) changes the value without a
    // comma keydown. What follows the last comma is still being typed.
    fireEvent.input(input, { target: { value: 'design, ideas,draf' } })
    expect(s().notes[none].tags).toEqual(['design', 'ideas'])
    expect(input).toHaveValue('draf')
  })

  it('adds every tag of a pasted list, however long, each cut to the longest a tag can be', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    await user.click(input)
    await user.paste('alpha, beta, gamma, delta, epsilon, zeta')
    expect(s().notes[none].tags).toEqual(['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'])
    expect(input).toHaveValue('')
    await user.paste(`${'x'.repeat(40)}, eta`)
    expect(s().notes[none].tags?.slice(-2)).toEqual(['x'.repeat(TAG_MAX_LENGTH), 'eta'])
    expect(toastStore.getState().toasts).toEqual([])
  })

  it('says how many pasted tags didn’t fit on the note', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    const many = Array.from({ length: TAGS_PER_NOTE - 2 }, (_, i) => `t${i}`)
    act(() => s().setNoteTags(none, many))
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    await user.click(within(dialog).getByRole('textbox', { name: 'Add a tag' }))
    // t0 is on the note already: not one that didn't fit. Nor is a tag counted twice.
    await user.paste('one, t0, two, three, four, Four')
    expect(s().notes[none].tags).toEqual([...many, 'one', 'two'])
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
      `A note can have ${TAGS_PER_NOTE} tags at most, so 2 weren’t added.`,
    ])
  })

  it('opens with the field ready to type in, on a note that has tags too', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, work } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(work))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    expect(within(dialog).getByRole('textbox', { name: 'Add a tag' })).toHaveFocus()
    await user.keyboard('ideas{Enter}')
    expect(s().notes[work].tags).toEqual(['Work', 'urgent', 'ideas'])
  })

  it('a held Backspace empties the field but takes no tags off', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    act(() => s().setNoteTags(none, ['a', 'b', 'c', 'd', 'e']))
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'xy')
    await user.keyboard('{Backspace>6/}')
    expect(input).toHaveValue('')
    expect(s().notes[none].tags).toEqual(['a', 'b', 'c', 'd', 'e'])
    // A fresh press on the empty field still takes the last tag off.
    await user.keyboard('{Backspace}')
    expect(s().notes[none].tags).toEqual(['a', 'b', 'c', 'd'])
  })

  it('says which tag Backspace took off, each time', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    act(() => s().setNoteTags(none, ['a', 'b']))
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    const status = within(dialog).getByRole('status')
    expect(status).toBeEmptyDOMElement()
    await user.type(input, '{Backspace}')
    expect(s().notes[none].tags).toEqual(['a'])
    expect(status).toHaveTextContent('Removed tag b')
    // Put back and taken off again: said again.
    await user.type(input, 'b{Enter}')
    expect(status).toBeEmptyDOMElement()
    await user.keyboard('{Backspace}')
    expect(status).toHaveTextContent('Removed tag b')
  })

  it('keeps focus in the dialog’s controls as tags come and go', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    act(() => s().setNoteTags(none, ['a', 'b', 'c']))
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const remove = (t: string) => within(dialog).getByRole('button', { name: `Remove tag ${t}` })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    // The next tag's ×, else the one before, else the field.
    await user.click(remove('b'))
    expect(remove('c')).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(remove('a')).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(s().notes[none].tags ?? []).toEqual([])
    expect(input).toHaveFocus()
    // A suggestion, once added, leaves the list: focus goes back to the field.
    await user.click(within(dialog).getByRole('button', { name: 'Add tag home' }))
    expect(s().notes[none].tags).toEqual(['home'])
    expect(input).toHaveFocus()
  })

  it('the tag field has an outline that stands out (3:1), not the faint divider colour', async () => {
    media = stubMedia({ phone, touch: phone })
    const { none } = setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    expect(input).toHaveClass('border-border-field')
    expect(input).not.toHaveClass('border-border')
  })

  it('Enter that only confirms IME text does not add a tag', async () => {
    media = stubMedia({ phone, touch: phone })
    const { s, none } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => tagsStore.getState().open(none))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    const input = within(dialog).getByRole('textbox', { name: 'Add a tag' })
    await user.type(input, 'しごと')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(s().notes[none].tags ?? []).toEqual([])
    expect(input).toHaveValue('しごと')
  })
})

it('is a palette command, and Back closes it on phones', async () => {
  media = stubMedia({ phone: true, touch: true })
  const { store, s } = setup()
  render(<App />)
  act(() => COMMANDS.find((c) => c.id === 'note.tags')!.run({ store }))
  expect(tagsStore.getState().noteId).toBe(s().session.activeTabId)
  await screen.findByRole('dialog', { name: 'Tags' })
  expect(phoneStore.getState().stack).toEqual([{ kind: 'app', id: 'tags' }])
})

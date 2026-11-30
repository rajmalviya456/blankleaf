import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import { createAppStore, initStore } from '../../store/store'
import { viewForNote } from '../editor/activeView'
import { OutlinePanel } from './OutlinePanel'
import { OUTLINE_ROOM_QUERY } from './outlineRoom'

let media: ReturnType<typeof stubMedia> | undefined
afterEach(() => media?.restore())

const DOC = '# Plan\n\nintro\n\n## Week one\n\nwork\n\n## Week two\n\nrest'

/** `room`: whether the window is wide enough for the panel beside the note (768px and up). */
function setup(markdown = true, { room = true } = {}) {
  media = stubMedia({ wide: room })
  const stubbed = window.matchMedia
  window.matchMedia = ((q: string) =>
    q === OUTLINE_ROOM_QUERY
      ? ({ matches: room, media: q, addEventListener() {}, removeEventListener() {} } as never)
      : stubbed(q)) as typeof window.matchMedia
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: DOC })
  s().setLanguage(id, markdown ? 'markdown' : 'plaintext')
  return { store, s, id }
}

const outline = () => screen.queryByRole('navigation', { name: 'Outline' })

describe('outline panel', () => {
  it('shows the new note’s headings straight away when switching to a long note', () => {
    const { s, id } = setup()
    const big = s().newNote({ content: '# Big note\n\n' + 'word '.repeat(5000) })
    s().setLanguage(big, 'markdown')
    s().updateSettings({ showOutline: true })
    s().setActive(id)
    render(<App />)
    expect(within(outline()!).getByRole('button', { name: 'Plan' })).toBeInTheDocument()
    act(() => s().setActive(big))
    const list = within(outline()!).getByRole('list')
    expect(within(list).getByRole('button', { name: 'Big note' })).toBeInTheDocument()
    expect(within(list).queryByRole('button', { name: 'Plan' })).toBeNull()
  })

  it('is off until turned on, then lists the headings', () => {
    const { store, s } = setup()
    render(<App />)
    expect(outline()).toBeNull()
    act(() => COMMANDS.find((c) => c.id === 'view.outline')!.run({ store }))
    expect(s().settings.showOutline).toBe(true)
    const items = within(within(outline()!).getByRole('list')).getAllByRole('button')
    expect(items.map((b) => b.textContent)).toEqual(['Plan', 'Week one', 'Week two'])
  })

  it('jumps to a heading when clicked', async () => {
    const { s, id } = setup()
    act(() => s().updateSettings({ showOutline: true }))
    render(<App />)
    await userEvent.click(within(outline()!).getByRole('button', { name: 'Week two' }))
    const view = viewForNote(id)!
    expect(view.state.selection.main.head).toBe(DOC.indexOf('## Week two'))
    expect(view.hasFocus).toBe(true)
  })

  it('marks the heading the cursor is under', () => {
    const { s, id } = setup()
    act(() => s().updateSettings({ showOutline: true }))
    render(<App />)
    act(() => viewForNote(id)!.dispatch({ selection: { anchor: DOC.indexOf('work') } }))
    expect(within(outline()!).getByRole('button', { name: 'Week one' })).toHaveAttribute(
      'aria-current',
      'location',
    )
  })

  it('stays on for other Markdown notes, and says so when a note has no headings', () => {
    const { s } = setup()
    act(() => s().updateSettings({ showOutline: true }))
    const other = s().newNote({ content: 'just text' })
    act(() => s().setLanguage(other, 'markdown'))
    render(<App />)
    expect(within(outline()!).getByText(/No headings yet/)).toBeInTheDocument()
  })

  it('is not shown for plain notes', () => {
    const { s } = setup(false)
    act(() => s().updateSettings({ showOutline: true }))
    render(<App />)
    expect(outline()).toBeNull()
  })

  it('has a close button that turns it off', async () => {
    const { s } = setup()
    act(() => s().updateSettings({ showOutline: true }))
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: 'Close outline' }))
    expect(s().settings.showOutline).toBe(false)
    expect(outline()).toBeNull()
  })
})

describe('the outline with no room beside the note (an iPad mini upright, 744px)', () => {
  it('Alt+O shows the headings in the toolbar’s Outline menu instead, and Esc goes back to the note', async () => {
    const { s, id } = setup(true, { room: false })
    render(<App />)
    act(() => viewForNote(id)!.focus())
    fireEvent.keyDown(window, { code: 'KeyO', key: 'o', altKey: true })
    // Not a setting that changes with nothing to show for it.
    expect(s().settings.showOutline).toBe(false)
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['Plan', 'Week one', 'Week two'])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(viewForNote(id)!.hasFocus).toBe(true))
  })

  it('“Keep open beside the note” is off, and says why', async () => {
    setup(true, { room: false })
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: 'Outline' }))
    const keep = await screen.findByRole('menuitemcheckbox', { name: 'Keep open beside the note' })
    expect(keep).toHaveAttribute('aria-disabled', 'true')
    expect(keep).toHaveAccessibleDescription('Needs a wider window')
  })
})

describe('outline rows as the note changes', () => {
  it('keeps each heading’s row when text is typed above them', () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const id = s().newNote({ content: `${DOC}\n\n## Week one\n\nagain` })
    render(<OutlinePanel noteId={id} />)
    const rows = () => within(outline()!).getAllByRole('listitem')
    const before = rows()
    expect(before.map((li) => li.textContent)).toEqual(['Plan', 'Week one', 'Week two', 'Week one'])
    // A letter typed near the top moves every heading along.
    act(() => s().updateContent(id, s().notes[id].content.replace('intro', 'an intro')))
    const after = rows()
    expect(after.map((li) => li.textContent)).toEqual(['Plan', 'Week one', 'Week two', 'Week one'])
    after.forEach((li, i) => expect(li).toBe(before[i]))
  })
})

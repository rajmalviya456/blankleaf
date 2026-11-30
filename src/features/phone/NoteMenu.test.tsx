import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { unlockedStore } from '../lock/lockStore'
import { shareStore } from '../share/shareStore'
import { phoneStore } from './phoneStore'

let media: ReturnType<typeof stubMedia>
beforeEach(() => phoneStore.setState({ stack: [], previewByTab: {} }))
afterEach(() => {
  media?.restore()
  unlockedStore.setState({ counts: null })
})

function setup(content = 'one two three\nfour') {
  media = stubMedia({ phone: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote()
  s().updateContent(id, content)
  render(<App />)
  return { s, id, user: userEvent.setup() }
}
const openMenu = async () => {
  act(() => phoneStore.getState().open('menu'))
  return screen.findByRole('dialog', { name: 'Note menu' })
}

describe('Note menu', () => {
  it('lists every note action, in order', async () => {
    setup()
    const menu = await openMenu()
    const names = within(menu)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim())
    const order = [
      'Format: Plain text (auto)',
      'Smaller text',
      'Larger text',
      'Find and replace',
      'Share via link…',
      'Copy all text',
      'Download',
      'Download as web page (.html)',
      'Download as Word (.docx)',
      'Print or save as PDF…',
      'Readability',
      'Duplicate',
      'Pin',
      'Rename',
      'Zen mode',
      'Commands…',
      'Move to Trash',
    ]
    const at = order.map((n) => names.indexOf(n))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(within(menu).getByRole('switch', { name: 'Wrap long lines' })).toBeInTheDocument()
  })

  it('runs actions: share opens the share dialog, copy writes the clipboard, trash moves the note', async () => {
    const { s, id, user } = setup('copy me')
    const write = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: write },
    })
    let menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Copy all text' }))
    expect(write).toHaveBeenCalledWith('copy me')
    menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Share via link…' }))
    expect(shareStore.getState().dialogNoteId).toBe(id)
    act(() => shareStore.getState().close())
    menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Move to Trash' }))
    expect(s().notes[id].deletedAt).not.toBeNull()
  })

  it('shows Move to Trash in the danger colour (no competing text colour)', async () => {
    setup()
    const menu = await openMenu()
    const trash = within(menu).getByRole('button', { name: 'Move to Trash' })
    expect(trash).toHaveClass('text-danger')
    expect(trash).not.toHaveClass('text-fg')
    expect(within(menu).getByRole('button', { name: 'Duplicate' })).toHaveClass('text-fg')
  })

  it('Find and replace puts the cursor in the Find box, not back in the note', async () => {
    const { s, id, user } = setup('find me here')
    // The note is being typed in when the menu opens, so closing the menu hands focus back to it.
    await user.click(document.querySelector('.cm-content')!)
    const menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Find and replace' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Note menu' })).toBeNull())
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(screen.getByRole('textbox', { name: 'Find' })).toHaveFocus()
    await user.keyboard('me')
    expect(s().notes[id].content).toBe('find me here')
  })

  it('Find and replace in Preview switches the note to Edit and puts the cursor in the Find box', async () => {
    const { s, id, user } = setup('# Notes\nfind me here')
    act(() => s().setNoteMode(id, 'markdown'))
    act(() => phoneStore.getState().setPreview(id, true))
    expect(document.querySelector('.cm-editor')).toBeNull()
    const menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Find and replace' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Find' })).toHaveFocus())
    expect(phoneStore.getState().previewByTab[id]).toBe(false)
    // Still there once the menu has finished closing.
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(screen.getByRole('textbox', { name: 'Find' })).toHaveFocus()
    await user.keyboard('me')
    expect(s().notes[id].content).toBe('# Notes\nfind me here')
  })

  it('text size − / + changes this note’s phone size (16–72), not Settings or the laptop size', async () => {
    const { s, id, user } = setup()
    const menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Larger text' }))
    expect(s().notes[id].phoneFontSize).toBe(17)
    await user.click(within(menu).getByRole('button', { name: 'Smaller text' }))
    await user.click(within(menu).getByRole('button', { name: 'Smaller text' }))
    expect(s().notes[id].phoneFontSize).toBeUndefined()
    expect(within(menu).getByRole('button', { name: 'Smaller text' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(s().settings.phoneEditorFontSize).toBe(16)
    expect(s().notes[id].fontSize).toBeUndefined()
  })

  it('text size − stays reachable by keyboard at the smallest size, and does nothing', async () => {
    const { s, id, user } = setup()
    const menu = await openMenu()
    const smaller = within(menu).getByRole('button', { name: 'Smaller text' })
    // A disabled button can't hold focus: pressing it to the limit would drop focus to the page.
    act(() => smaller.focus())
    expect(smaller).toHaveFocus()
    expect(smaller).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}')
    expect(s().notes[id].phoneFontSize).toBeUndefined()
    expect(smaller).toHaveFocus()
  })

  it('font picks this note’s font; the Settings font follows Settings again', async () => {
    const { s, id, user } = setup()
    const menu = await openMenu()
    const fonts = within(menu).getByRole('radiogroup', { name: 'Font' })
    await user.click(within(fonts).getByRole('radio', { name: 'Serif' }))
    expect(s().notes[id].font).toBe('serif')
    expect(within(fonts).getByRole('radio', { name: 'Serif' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await user.click(within(fonts).getByRole('radio', { name: 'Mono' }))
    expect(s().notes[id].font).toBeUndefined()
  })

  it('switches and the chosen font show an edge (3:1), not only a faint tint', async () => {
    setup()
    const menu = await openMenu()
    for (const sw of within(menu).getAllByRole('switch'))
      expect(sw).toHaveClass('border', 'border-border-field')
    // Only the chosen font is ringed: the class applies while aria-checked is true.
    for (const font of within(within(menu).getByRole('radiogroup', { name: 'Font' })).getAllByRole(
      'radio',
    ))
      expect(font).toHaveClass('aria-checked:ring-1', 'aria-checked:ring-border-field')
  })

  it('footer shows line, column, words and characters', async () => {
    const { s, id } = setup('one two three\nfour')
    act(() => s().setViewState(id, { anchor: 16, head: 16 }))
    const menu = await openMenu()
    expect(menu).toHaveTextContent('Ln 2, Col 3 · 4 words · 18 chars')
  })

  it('footer says 1 word and 1 char, not 1 words', async () => {
    setup('a')
    const menu = await openMenu()
    expect(menu).toHaveTextContent('Ln 1, Col 1 · 1 word · 1 char · 1 min read')
  })

  it('footer puts thousands separators in every number', async () => {
    setup(('word '.repeat(9) + 'word\n').repeat(25_000))
    const menu = await openMenu()
    expect(menu).toHaveTextContent('250,000 words · 1,250,000 chars · 1,250 min read')
  })

  it('shows the word goal with thousands separators', async () => {
    const { s, id } = setup()
    act(() => s().setWordGoal(id, 1500))
    const menu = await openMenu()
    expect(within(menu).getByRole('button', { name: 'Word goal: 1,500' })).toBeInTheDocument()
  })

  it('footer counts the selection too', async () => {
    const { s, id } = setup('one two three\nfour')
    act(() => s().setViewState(id, { anchor: 0, head: 7 }))
    const menu = await openMenu()
    expect(menu).toHaveTextContent('2 words, 7 chars selected')
  })

  it('footer counts a locked note from its unlocked text, and shows none while it’s locked', async () => {
    const { s, id } = setup('secret words here')
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    const menu = await openMenu()
    expect(menu).not.toHaveTextContent(/Ln \d|\d+ words?\b|\d+ chars?\b/)
    act(() =>
      unlockedStore.setState({
        counts: {
          noteId: id,
          line: 2,
          col: 4,
          words: 3,
          chars: 17,
          selected: { words: 1, chars: 6 },
        },
      }),
    )
    expect(menu).toHaveTextContent('Ln 2, Col 4 · 3 words · 17 chars · 1 min read')
    expect(menu).toHaveTextContent('1 word, 6 chars selected')
  })

  it('format sheet filters by typing and sets the language', async () => {
    const { s, id, user } = setup()
    const menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Format: Plain text (auto)' }))
    const sheet = await screen.findByRole('dialog', { name: 'Format' })
    await user.type(within(sheet).getByRole('searchbox', { name: 'Find a format' }), 'pyth')
    expect(within(sheet).queryByRole('button', { name: /JSON/ })).toBeNull()
    await user.click(within(sheet).getByRole('button', { name: /Python/ }))
    expect(s().notes[id].language).toBe('python')
  })

  it('zen on a phone shows a persistent "Exit zen" button', async () => {
    const { s, user } = setup()
    const menu = await openMenu()
    await user.click(within(menu).getByRole('button', { name: 'Zen mode' }))
    expect(s().session.zen).toBe(true)
    const exit = await screen.findByRole('button', { name: 'Exit zen' })
    // Clear of the notch with the phone on its side, as well as of the status bar.
    expect(exit.className).toContain('safe-area-inset-right')
    await user.click(exit)
    expect(s().session.zen).toBe(false)
  })
})

describe('Note menu: Linked from', () => {
  it('lists the notes that link to this one, and opens one', async () => {
    media = stubMedia({ phone: true })
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const journal = s().newNote({ title: 'Journal', content: 'see [[Plan]]' })
    s().newNote({ title: 'Plan', content: 'the plan' })
    render(<App />)
    const user = userEvent.setup()
    const menu = await openMenu()
    expect(within(menu).getByText('Linked from')).toBeInTheDocument()
    await user.click(within(menu).getByRole('button', { name: 'Journal' }))
    expect(s().session.activeTabId).toBe(journal)
  })
})

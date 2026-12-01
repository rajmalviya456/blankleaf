import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event'
import { getSearchQuery } from '@codemirror/search'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import { createAppStore, initStore } from '../../store/store'
import { Editor } from '../editor/Editor'
import { phoneStore } from '../phone/phoneStore'
import { Toolbar } from '../toolbar/Toolbar'
import { SYMBOL_GROUPS, findSymbols } from './symbols'
import { symbolStore } from './symbolStore'

function setup(content = 'Go ') {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content })
  const utils = render(
    <>
      <Toolbar noteId={id} />
      <Editor noteId={id} />
    </>,
  )
  const view = EditorView.findFromDOM(utils.container.querySelector('.cm-editor') as HTMLElement)!
  act(() => view.dispatch({ selection: { anchor: content.length } }))
  return { s, id, store, view, user: userEvent.setup() }
}

/** Opens the picker on its Emoji tab, once the emoji have loaded. */
async function openEmoji(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
  await user.click(await screen.findByRole('tab', { name: 'Emoji' }))
  return screen.findByRole('button', { name: 'grinning face' })
}

describe('symbols', () => {
  it('has arrows, maths, money, typography and marks', () => {
    const all = SYMBOL_GROUPS.flatMap((g) => g.items.map((i) => i.char))
    for (const c of ['→', '±', '½', '€', '₹', '—', '©', '✓']) expect(all).toContain(c)
  })

  it('finds symbols by name', () => {
    expect(findSymbols('arrow').map((s) => s.char)).toContain('→')
    expect(findSymbols('half').map((s) => s.char)).toEqual(['½'])
    expect(findSymbols('rupee').map((s) => s.char)).toEqual(['₹'])
    expect(findSymbols('arrows').map((s) => s.char)).toContain('→')
    expect(findSymbols('degrees').map((s) => s.char)).toEqual(['°'])
    expect(findSymbols('°').map((s) => s.char)).toEqual(['°'])
  })

  it('names symbols plainly, keeping the words they’re also found by apart', () => {
    const all = SYMBOL_GROUPS.flatMap((g) => g.items)
    const named = (c: string) => all.find((s) => s.char === c)!.name
    expect(named('✓')).toBe('check mark')
    expect(named('×')).toBe('times')
    expect(named('¥')).toBe('yen')
    expect(named('’')).toBe('right single quote')
    expect(named('²')).toBe('squared')
    expect(findSymbols('tick').map((s) => s.char)).toContain('✓')
    expect(findSymbols('multiply').map((s) => s.char)).toContain('×')
    expect(findSymbols('apostrophe').map((s) => s.char)).toContain('’')
    expect(findSymbols('superscript two').map((s) => s.char)).toEqual(['²'])
  })
})

describe('symbol picker', () => {
  afterEach(() => act(() => symbolStore.getState().setOpen(false)))

  it('stays open after a pick, so several can be typed in a row', async () => {
    const { s, id, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.click(await screen.findByRole('tab', { name: 'Emoji' }))
    const grin = await screen.findByRole('button', { name: 'grinning face' })
    await user.click(grin)
    await user.click(screen.getByRole('button', { name: 'grinning face' }))
    expect(s().notes[id].content).toBe('Go 😀😀')
    expect(screen.getByRole('dialog', { name: 'Insert symbol or emoji' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Inserted grinning face')
    // Keyboard: the picked button keeps focus, so Enter types it again.
    expect(screen.getByRole('button', { name: 'grinning face' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(s().notes[id].content).toBe('Go 😀😀😀')
    // Escape closes it and puts you back in the note, after what was typed.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Insert symbol or emoji' })).toBeNull()
    expect(document.activeElement?.closest('.cm-editor')).not.toBeNull()
    await user.keyboard('!')
    expect(s().notes[id].content).toBe('Go 😀😀😀!')
  })

  it('Escape that only ends typing with an input method (Japanese, Chinese…) leaves it open', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    const search = await screen.findByRole('searchbox')
    // As browsers send it while composing: isComposing (Safari: keyCode 229).
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(search, { key: 'Escape', ...init })
      expect(screen.getByRole('dialog', { name: 'Insert symbol or emoji' })).toBeInTheDocument()
    }
    fireEvent.keyDown(search, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Insert symbol or emoji' })).toBeNull(),
    )
  })

  it('inserts a symbol at the cursor from the toolbar', async () => {
    const { s, id, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.type(await screen.findByRole('searchbox', { name: 'Find a symbol' }), 'right arrow')
    // The emoji ➡️ shares the name; plain symbols come first.
    await user.click(screen.getAllByRole('button', { name: 'right arrow' })[0])
    expect(s().notes[id].content).toBe('Go →')
  })

  it('inserts an emoji', async () => {
    const { s, id, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.click(await screen.findByRole('tab', { name: 'Emoji' }))
    await user.click(await screen.findByRole('button', { name: 'grinning face' }))
    expect(s().notes[id].content).toBe('Go 😀')
  })

  // The chosen category's tint is faint (1.2:1): an accent edge shows it (3:1), as a pressed
  // symbol has.
  it('the chosen emoji category shows an edge (3:1), not only a faint tint', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.click(await screen.findByRole('tab', { name: 'Emoji' }))
    const categories = await screen.findByRole('tablist', { name: 'Emoji categories' })
    for (const tab of within(categories).getAllByRole('tab'))
      expect(tab).toHaveClass('aria-selected:ring-1', 'aria-selected:ring-accent')
  })

  it('shows every emoji category, not just a few favourites', async () => {
    const { s, id, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.click(await screen.findByRole('tab', { name: 'Emoji' }))
    const categories = await screen.findByRole('tablist', { name: 'Emoji categories' })
    await user.click(within(categories).getByRole('tab', { name: 'Food & drink' }))
    await user.click(await screen.findByRole('button', { name: 'taco' }))
    expect(s().notes[id].content).toBe('Go 🌮')
  })

  it('types people emoji in the chosen skin tone and remembers it', async () => {
    const { s, id, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.click(await screen.findByRole('tab', { name: 'Emoji' }))
    const tones = await screen.findByRole('group', { name: 'Skin tone' })
    expect(within(tones).getByRole('button', { name: 'Default' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(within(tones).getByRole('button', { name: 'Medium' }))
    expect(within(tones).getByRole('button', { name: 'Medium' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(s().settings.emojiSkinTone).toBe(3)
    const categories = screen.getByRole('tablist', { name: 'Emoji categories' })
    await user.click(within(categories).getByRole('tab', { name: 'People' }))
    await user.click(await screen.findByRole('button', { name: 'waving hand' }))
    expect(s().notes[id].content).toBe('Go 👋🏽')
  })

  it('finds any emoji by search', async () => {
    const { s, id, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.type(await screen.findByRole('searchbox', { name: 'Find a symbol' }), 'unicorn')
    await user.click(await screen.findByRole('button', { name: 'unicorn' }))
    expect(s().notes[id].content).toBe('Go 🦄')
  })

  it('opens from the command palette', () => {
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'edit.symbol')!.run({ store }))
    expect(symbolStore.getState().open).toBe(true)
    act(() => symbolStore.getState().setOpen(false))
  })

  it('types a symbol picked for Find or Replace into that box, not over the match in the note', async () => {
    const { s, id, view } = setup('Go to -> here')
    // The find widget's box lets clicks through (pointer-events: none); index.css, not loaded
    // here, turns them back on for the widget itself.
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never })
    await user.click(screen.getByRole('button', { name: 'Find and replace' }))
    await user.type(screen.getByRole('textbox', { name: 'Find' }), '->{Enter}')
    await user.click(screen.getByRole('button', { name: 'Toggle replace' }))
    const replace = screen.getByRole('textbox', { name: 'Replace' })
    expect(replace).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    await user.click(await screen.findByRole('button', { name: 'right arrow' }))
    expect(s().notes[id].content).toBe('Go to -> here')
    expect(replace).toHaveValue('→')
    // The panel saw it, so Replace puts in the arrow.
    expect(getSearchQuery(view.state).replace).toBe('→')
    // Ctrl+Z and Ctrl+Shift+Z step through what went into Replace; the note is left alone.
    await user.keyboard('{Control>}z{/Control}')
    expect(replace).toHaveValue('')
    expect(getSearchQuery(view.state).replace).toBe('')
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    expect(replace).toHaveValue('→')
    expect(s().notes[id].content).toBe('Go to -> here')
    // Escape goes back to Replace, after the arrow.
    await user.keyboard('{Escape}')
    expect(replace).toHaveFocus()
    expect((replace as HTMLInputElement).selectionStart).toBe(1)
  })

  it('undoes and redoes in the note with Ctrl+Z, but leaves the search box its own undo', async () => {
    const { s, id, user } = setup()
    const grin = await openEmoji(user)
    await user.click(grin)
    expect(s().notes[id].content).toBe('Go 😀')
    expect(grin).toHaveFocus()
    await user.keyboard('{Control>}z{/Control}')
    expect(s().notes[id].content).toBe('Go ')
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    expect(s().notes[id].content).toBe('Go 😀')
    await user.keyboard('{Control>}z{/Control}{Control>}y{/Control}')
    expect(s().notes[id].content).toBe('Go 😀')
    expect(screen.getByRole('dialog', { name: 'Insert symbol or emoji' })).toBeInTheDocument()
    await user.type(screen.getByRole('searchbox', { name: 'Find a symbol' }), 'cat')
    await user.keyboard('{Control>}z{/Control}')
    expect(s().notes[id].content).toBe('Go 😀')
  })

  it('is one Tab stop: arrow keys move through the grid as it’s laid out', async () => {
    const { s, id, user } = setup()
    const grin = await openEmoji(user)
    const grid = screen.getByRole('grid', { name: 'Smileys' })
    const items = within(grid).getAllByRole('button')
    expect(items[0]).toBe(grin)
    expect(within(grid).getAllByRole('row')[0].querySelectorAll('[role="gridcell"]')).toHaveLength(
      8,
    )
    expect(items.filter((b) => b.tabIndex === 0)).toEqual([grin])
    act(() => grin.focus())
    const at = () => items.indexOf(document.activeElement as HTMLElement)
    await user.keyboard('{ArrowDown}')
    expect(at()).toBe(8)
    await user.keyboard('{ArrowRight}')
    expect(at()).toBe(9)
    expect(items.filter((b) => b.tabIndex === 0)).toEqual([items[9]])
    await user.keyboard('{ArrowUp}')
    expect(at()).toBe(1)
    await user.keyboard('{End}')
    expect(at()).toBe(7)
    await user.keyboard('{ArrowRight}')
    expect(at()).toBe(8)
    await user.keyboard('{Home}')
    expect(at()).toBe(8)
    await user.keyboard('{ArrowLeft}')
    expect(at()).toBe(7)
    await user.keyboard('{PageDown}')
    expect(at() % 8).toBe(7)
    expect(at()).toBeGreaterThan(15)
    await user.keyboard('{PageUp}')
    expect(at()).toBe(7)
    await user.keyboard('{Control>}{End}{/Control}')
    expect(at()).toBe(items.length - 1)
    await user.keyboard('{ArrowDown}{ArrowRight}')
    expect(at()).toBe(items.length - 1)
    await user.keyboard('{Control>}{Home}{/Control}')
    expect(at()).toBe(0)
    await user.keyboard('{ArrowUp}{ArrowLeft}')
    expect(at()).toBe(0)
    await user.keyboard('{ArrowRight}{Enter} ')
    expect(s().notes[id].content).toBe(`Go ${items[1].textContent}${items[1].textContent}`)
    // A few stops for the whole picker, not one per emoji.
    const dialog = screen.getByRole('dialog', { name: 'Insert symbol or emoji' })
    const stops = [...dialog.querySelectorAll<HTMLElement>('button, input')].filter(
      (el) => el.tabIndex >= 0,
    )
    expect(stops.length).toBeLessThanOrEqual(10)
  })

  it('moves between groups and between emoji categories with arrow keys, as tabs do', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    const groups = await screen.findByRole('tablist', { name: 'Symbol groups' })
    const tabs = within(groups).getAllByRole('tab')
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1, -1])
    const panel = document.getElementById(tabs[0].getAttribute('aria-controls') ?? '')
    expect(panel).toHaveAttribute('role', 'tabpanel')
    expect(panel).toHaveAccessibleName('Arrows')
    act(() => tabs[0].focus())
    await user.keyboard('{ArrowRight}')
    expect(tabs[1]).toHaveFocus()
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1])
    expect(panel).toHaveAccessibleName('Maths')
    expect(within(panel!).getByRole('button', { name: 'plus minus' })).toBeInTheDocument()
    await user.keyboard('{End}')
    expect(tabs[5]).toHaveFocus()
    expect(tabs[5]).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowRight}')
    expect(tabs[0]).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(tabs[5]).toHaveFocus()
    const categories = await screen.findByRole('tablist', { name: 'Emoji categories' })
    const cats = within(categories).getAllByRole('tab')
    expect(cats.filter((t) => t.tabIndex === 0)).toEqual([cats[0]])
    act(() => cats[0].focus())
    await user.keyboard('{ArrowLeft}')
    expect(cats.at(-1)).toHaveFocus()
    expect(cats.at(-1)).toHaveAttribute('aria-selected', 'true')
    const flags = document.getElementById(cats.at(-1)!.getAttribute('aria-controls') ?? '')
    expect(flags).toHaveAttribute('role', 'tabpanel')
    expect(flags).toHaveAccessibleName('Flags')
    expect(await within(flags!).findByRole('button', { name: 'flag: India' })).toBeInTheDocument()
    await user.keyboard('{Home}')
    expect(cats[0]).toHaveFocus()
  })

  it('says how many it found, or that it found none', async () => {
    const { user } = setup()
    await openEmoji(user)
    const search = screen.getByRole('searchbox', { name: 'Find a symbol' })
    await user.type(search, 'zzzz')
    expect(screen.getByText('Nothing called “zzzz”.')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Nothing called “zzzz”'),
    )
    await user.clear(search)
    await user.type(search, 'right arrow')
    const n = within(screen.getByRole('grid')).getAllByRole('button').length
    expect(n).toBeGreaterThan(1)
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(new RegExp(`^${n} results$`)),
    )
    await user.clear(search)
    await user.type(search, 'rupee')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^1 result$/))
  })

  it('announces each symbol it types, even the same one again', async () => {
    const { user } = setup()
    const grin = await openEmoji(user)
    const status = screen.getByRole('status')
    await user.click(grin)
    const first = status.textContent
    expect(status).toHaveTextContent('Inserted grinning face')
    await user.click(grin)
    expect(status).toHaveTextContent('Inserted grinning face')
    expect(status.textContent).not.toBe(first)
    const second = status.textContent
    await user.keyboard('{Enter}')
    expect(status.textContent).not.toBe(second)
    // Plain names, without the words they're found by.
    await user.click(screen.getByRole('tab', { name: 'Marks' }))
    await user.click(screen.getByRole('button', { name: 'check mark' }))
    expect(status).toHaveTextContent(/^Inserted check mark$/)
  })

  it('shows each group, category and search from the top', async () => {
    const { user } = setup()
    await openEmoji(user)
    const grid = () => screen.getByRole('grid')
    grid().scrollTop = 600
    await user.click(screen.getByRole('tab', { name: 'People' }))
    expect(grid().scrollTop).toBe(0)
    grid().scrollTop = 600
    await user.type(screen.getByRole('searchbox', { name: 'Find a symbol' }), 'fa')
    expect(grid().scrollTop).toBe(0)
    grid().scrollTop = 600
    await user.type(screen.getByRole('searchbox', { name: 'Find a symbol' }), 'c')
    expect(grid().scrollTop).toBe(0)
  })

  it('brings its button into view as it opens (a phone’s toolbar row scrolls sideways)', () => {
    const { store } = setup()
    const button = screen.getByRole('button', { name: 'Insert symbol or emoji' })
    const scrolled: unknown[] = []
    button.scrollIntoView = (o?: boolean | ScrollIntoViewOptions) => void scrolled.push(o)
    act(() => COMMANDS.find((c) => c.id === 'edit.symbol')!.run({ store }))
    expect(scrolled).toEqual([{ block: 'nearest', inline: 'nearest' }])
    expect(screen.getByRole('dialog', { name: 'Insert symbol or emoji' })).toBeInTheDocument()
  })
})

describe('symbol picker on phones', () => {
  let media: ReturnType<typeof stubMedia>
  beforeEach(async () => {
    // The last test's unmount steps back over its history entries two of jsdom's tasks later:
    // let that land, then start on an entry of no sheet's, as a fresh page load does.
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    history.replaceState(null, '')
    phoneStore.setState({ stack: [] })
  })
  afterEach(() => {
    media?.restore()
    act(() => symbolStore.getState().setOpen(false))
  })
  /** Press Back and wait for the browser's popstate (jsdom fires it a moment later) to land. */
  const back = async () =>
    act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })

  it('has 44px targets, six emoji to a row, and the arrow keys follow the rows', async () => {
    media = stubMedia({ phone: true })
    const { user } = setup()
    const grin = await openEmoji(user)
    expect(screen.getByRole('searchbox', { name: 'Find a symbol' })).toHaveClass('max-sm:h-11')
    expect(screen.getByRole('tab', { name: 'Emoji' })).toHaveClass('max-sm:min-h-11')
    expect(screen.getByRole('tab', { name: 'People' })).toHaveClass('max-sm:size-11')
    const tones = screen.getByRole('group', { name: 'Skin tone' })
    expect(within(tones).getByRole('button', { name: 'Dark' })).toHaveClass('max-sm:size-11')
    expect(grin).toHaveClass('max-sm:min-h-11')
    const grid = screen.getByRole('grid', { name: 'Smileys' })
    const rows = within(grid).getAllByRole('row')
    expect(rows[0].querySelectorAll('[role="gridcell"]')).toHaveLength(6)
    act(() => grin.focus())
    await user.keyboard('{ArrowDown}')
    expect(within(grid).getAllByRole('button')[6]).toHaveFocus()
  })

  it('Back closes the picker, not the app', async () => {
    media = stubMedia({ phone: true, touch: true })
    initStore(createAppStore()).getState().newNote({ content: 'Go ' })
    // The app's own page, with another before it that Back must not reach.
    history.pushState({ page: 'notes' }, '')
    render(<App />)
    const start = history.length
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Insert symbol or emoji' }))
    expect(
      await screen.findByRole('dialog', { name: 'Insert symbol or emoji' }),
    ).toBeInTheDocument()
    expect(phoneStore.getState().stack).toHaveLength(1)
    expect(history.length).toBe(start + 1)
    await back()
    expect(symbolStore.getState().open).toBe(false)
    expect(screen.queryByRole('dialog', { name: 'Insert symbol or emoji' })).toBeNull()
    expect(phoneStore.getState().stack).toEqual([])
    expect(history.state).toEqual({ page: 'notes' })
  })
})

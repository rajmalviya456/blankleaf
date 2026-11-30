import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
  return { s, id, store, user: userEvent.setup() }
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

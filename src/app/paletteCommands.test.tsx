import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../tests/media'
import { COMMANDS, commandEnabled } from '../commands/registry'
import type { Note } from '../domain/types'
import { readabilityStore } from '../features/readability/readabilityStore'
import { createAppStore, getStore, initStore } from '../store/store'
import { App } from './App'

// jsdom reports a non-Mac platform: mod = Ctrl, Mod2 = Alt.
let media: ReturnType<typeof stubMedia> | undefined
afterEach(() => {
  media?.restore()
  media = undefined
  act(() => readabilityStore.getState().close())
})

function setup(patch: Partial<Note> = {}) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content: 'first note', ...patch })
  render(<App />)
  return { id, s: () => store.getState(), user: userEvent.setup() }
}

/** Two notes side by side: Beta active, Alpha beside it. */
function setupSide(patch: Partial<Note> = {}) {
  media = stubMedia({ wide: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const a = s().newNote({ title: 'Alpha', content: 'alpha text', ...patch })
  const b = s().newNote({ title: 'Beta', content: 'beta text' })
  s().setSplitNote(a)
  render(<App />)
  const side = screen.getByRole('region', { name: 'Side-by-side note: Alpha' })
  return { s, a, b, side, user: userEvent.setup() }
}

const markdown: Partial<Note> = {
  title: 'Plan',
  content: '# Plan\n\nSome text',
  mode: 'markdown',
  language: 'markdown',
}

const cmd = (id: string) => COMMANDS.find((c) => c.id === id)!
const run = (id: string) => act(() => cmd(id).run({ store: getStore() }))
/** A key pressed where the focus is (shortcuts are heard on the whole window). */
const press = (code: string, mods: Partial<KeyboardEvent> = {}) =>
  act(() => void fireEvent.keyDown(document.activeElement ?? window, { code, key: code, ...mods }))
const noteText = () => screen.getByRole('textbox', { name: 'Note text' })
/** What the palette leaves for later as it closes (handing focus back) has run. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))

async function openPalette(user: ReturnType<typeof userEvent.setup>, text = '') {
  press('KeyK', { ctrlKey: true })
  const dialog = await screen.findByRole('dialog', { name: /command palette/i })
  if (text) await user.type(within(dialog).getByRole('combobox'), text)
  return dialog
}

describe('Back to commands, from Change format…', () => {
  type User = ReturnType<typeof userEvent.setup>
  const ways: [string, (back: HTMLElement, user: User) => Promise<void>][] = [
    ['Enter', (_, user) => user.keyboard('{Enter}')],
    ['Space', (_, user) => user.keyboard(' ')],
    ['a click', (back, user) => user.click(back)],
  ]
  for (const [how, goBack] of ways)
    it(`${how} goes back to the commands, with the search box focused and empty`, async () => {
      const { s, id, user } = setup()
      const dialog = await openPalette(user, 'change format')
      await user.keyboard('{Enter}')
      const box = within(dialog).getByRole('combobox')
      await user.type(box, 'py')
      await user.keyboard('{Shift>}{Tab}{/Shift}')
      const back = within(dialog).getByRole('button', { name: 'Back to commands' })
      expect(back).toHaveFocus()
      await goBack(back, user)
      expect(s().notes[id].language).not.toBe('python')
      expect(box).toHaveFocus()
      expect(box).toHaveValue('')
      expect(within(dialog).queryByRole('button', { name: 'Back to commands' })).toBeNull()
      expect(within(dialog).getByRole('option', { name: /^New note/ })).toBeInTheDocument()
      // Typing goes to the search box again.
      await user.keyboard('zen')
      expect(box).toHaveValue('zen')
    })
})

describe('focus after a palette command', () => {
  it('Show Trash puts focus on the Trash list', async () => {
    const { user } = setup()
    act(() => noteText().focus())
    await openPalette(user, 'show trash')
    await user.keyboard('{Enter}')
    await settle()
    const list = await screen.findByRole('list', { name: 'Trashed notes' })
    await waitFor(() => expect(list).toHaveFocus())
    // And shows it: the page's focus ring, not hidden with outline-none (WCAG 2.4.7).
    expect(list).not.toHaveClass('outline-none')
  })

  it('opening Trash from the rail leaves focus on the rail', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Trash' }))
    await screen.findByRole('list', { name: 'Trashed notes' })
    expect(screen.getByRole('button', { name: 'Trash' })).toHaveFocus()
  })
})

describe('switching a Markdown note to Preview', () => {
  const pane = () => document.querySelector('.np-preview-pane')

  it('by Alt+P, moves focus from the editor to the preview, and back again', async () => {
    setup(markdown)
    act(() => noteText().focus())
    press('KeyP', { altKey: true }) // split: the editor stays, with the cursor
    expect(noteText()).toHaveFocus()
    press('KeyP', { altKey: true }) // preview
    await settle()
    expect(document.activeElement).toBe(pane())
    const preview = screen.getByRole('region', { name: 'Preview: Plan' })
    expect(preview).toHaveFocus()
    expect(preview).toHaveAttribute('tabindex', '0')
    press('KeyP', { altKey: true }) // edit
    await waitFor(() => expect(noteText()).toHaveFocus())
  })

  it('from the palette, moves focus to the preview, and back to the editor', async () => {
    const { s, id, user } = setup(markdown)
    act(() => s().setViewState(id, { previewMode: 'split' }))
    act(() => noteText().focus())
    await openPalette(user, 'markdown: edit')
    await user.keyboard('{Enter}')
    await settle()
    expect(s().session.perTab[id]?.previewMode).toBe('preview')
    expect(document.activeElement).toBe(pane())
    await openPalette(user, 'markdown: edit')
    await user.keyboard('{Enter}')
    await settle()
    expect(s().session.perTab[id]?.previewMode).toBe('edit')
    await waitFor(() => expect(noteText()).toHaveFocus())
  })

  it('leaves focus alone when it was somewhere else', async () => {
    setup(markdown)
    act(() => noteText().focus())
    press('KeyF', { ctrlKey: true, shiftKey: true })
    const search = await screen.findByRole('searchbox', { name: 'Search all notes' })
    await waitFor(() => expect(search).toHaveFocus())
    press('KeyP', { altKey: true })
    press('KeyP', { altKey: true })
    await settle()
    expect(pane()).not.toBeNull()
    expect(search).toHaveFocus()
  })

  it('in the side note, moves focus to its own preview', async () => {
    const { s, a, side } = setupSide({ mode: 'markdown', language: 'markdown' })
    act(() => (side.querySelector('.cm-content') as HTMLElement).focus())
    run('view.preview.cycle')
    run('view.preview.cycle')
    await settle()
    expect(s().session.perTab[a]?.previewMode).toBe('preview')
    expect(document.activeElement).toBe(side.querySelector('.np-preview-pane'))
    expect(within(side).getByRole('region', { name: 'Preview: Alpha' })).toHaveFocus()
    press('KeyP', { altKey: true }) // edit, in the side note still
    expect(s().session.perTab[a]?.previewMode).toBe('edit')
    await waitFor(() => expect(side.querySelector('.cm-content')).toHaveFocus())
  })
})

describe('commands that need the note’s editor', () => {
  it('Transforms and Format code are offered only while the editor shows', () => {
    const { s, id } = setup(markdown)
    const encode = cmd('text.base64.encode')
    const format = cmd('text.formatCode')
    expect(commandEnabled(encode, s())).toBe(true)
    expect(commandEnabled(format, s())).toBe(true)
    act(() => s().setViewState(id, { previewMode: 'preview' }))
    expect(commandEnabled(encode, s())).toBe(false)
    expect(commandEnabled(format, s())).toBe(false)
    act(() => s().setViewState(id, { previewMode: 'edit' }))
    expect(commandEnabled(encode, s())).toBe(true)
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    expect(commandEnabled(encode, s())).toBe(false)
    expect(commandEnabled(format, s())).toBe(false)
  })
})

describe('commands for what zen hides', () => {
  it('Readability leaves zen so its panel shows', async () => {
    const { s } = setup({ content: 'One short sentence. And another one.' })
    act(() => s().toggleZen())
    run('note.readability')
    expect(s().session.zen).toBe(false)
    expect(await screen.findByRole('region', { name: 'Readability' })).toBeInTheDocument()
  })

  it('Toggle sidebar leaves zen with the sidebar showing', () => {
    const { s } = setup()
    const sidebar = () => screen.queryByRole('complementary', { name: 'Side panel' })
    act(() => s().toggleZen())
    run('view.sidebar')
    expect(s().session.zen).toBe(false)
    expect(sidebar()).toBeInTheDocument()
    // Open already, only hidden by zen: it stays open.
    act(() => s().toggleZen())
    run('view.sidebar')
    expect(s().session.zen).toBe(false)
    expect(sidebar()).toBeInTheDocument()
  })
})

describe('Rename note', () => {
  it('renames the side note while it has the cursor', async () => {
    const { s, a, side } = setupSide()
    act(() => (side.querySelector('.cm-content') as HTMLElement).focus())
    expect(s().ui.sideFocused).toBe(true)
    press('F2')
    expect(s().ui.renamingId).toBe(a)
    expect(await screen.findByRole('textbox', { name: /rename/i })).toHaveValue('Alpha')
  })
})

describe('palette ranking', () => {
  const top = (dialog: HTMLElement) => within(dialog).getByRole('option', { selected: true })

  for (const [typed, format] of [
    ['java', /^Java\.java$/],
    ['r', /^R\.r$/],
    ['c', /^C \/ C\+\+\.cpp$/],
  ] as const)
    it(`in Change format…, "${typed}" highlights ${format.source}`, async () => {
      const { s, user } = setup()
      act(() => s().setUi({ paletteOpen: true, paletteMode: 'formats' }))
      const dialog = await screen.findByRole('dialog', { name: /command palette/i })
      await user.type(within(dialog).getByRole('combobox'), typed)
      expect(top(dialog)).toHaveTextContent(format)
    })

  for (const [typed, title] of [
    ['yaml to json', 'YAML → JSON'],
    ['decode url', 'URL decode'],
    ["what's new", 'What’s new'],
  ])
    it(`in the commands, "${typed}" highlights ${title}`, async () => {
      const { user } = setup()
      const dialog = await openPalette(user, typed)
      expect(top(dialog)).toHaveTextContent(new RegExp(`^${title}`))
    })
})

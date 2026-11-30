import { render, screen, within } from '@testing-library/react'
import { act } from 'react'
import { expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { ShortcutsSheet } from './ShortcutsSheet'

it('lists the editor’s own keys, including the code ones', async () => {
  const store = initStore(createAppStore())
  render(<ShortcutsSheet />)
  act(() => store.getState().setUi({ shortcutsOpen: true }))
  const editor = within(await screen.findByRole('region', { name: 'In the editor' }))
  for (const name of [
    'Find and replace',
    'Go to line',
    'Select next match',
    'Comment line (code notes)',
    'Collapse or expand a section or block (Markdown, code)',
    'Collapse or expand everything (Markdown, code)',
    'Indent / outdent',
    'Tidy a Markdown table, next / previous cell',
    'Insert a heading, list, table… (Markdown, start of a line)',
  ])
    expect(editor.getByText(name)).toBeInTheDocument()
  // jsdom isn't a Mac: Ctrl, not ⌘.
  expect(editor.getByText('Ctrl+/')).toBeInTheDocument()
})

it('lists the Markdown formatting keys, and says ⌘B bolds inside Markdown notes', async () => {
  const store = initStore(createAppStore())
  render(<ShortcutsSheet />)
  act(() => store.getState().setUi({ shortcutsOpen: true }))
  const md = within(await screen.findByRole('region', { name: 'Formatting in Markdown notes' }))
  expect(md.getByText('Bold')).toBeInTheDocument()
  expect(md.getByText('Ctrl+B')).toBeInTheDocument()
  expect(md.getByText('Link')).toBeInTheDocument()
  expect(md.getByText('Ctrl+Shift+K')).toBeInTheDocument()
  expect(screen.getByText('Toggle sidebar (outside Markdown notes)')).toBeInTheDocument()
})

/** The keys the sheet shows, open in a browser tab or in the installed app. */
async function sheetKeys(standalone = false) {
  const mm = window.matchMedia
  if (standalone)
    window.matchMedia = ((q: string) => ({
      matches: q === '(display-mode: standalone)',
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })) as unknown as typeof mm
  try {
    const store = initStore(createAppStore())
    render(<ShortcutsSheet />)
    act(() => store.getState().setUi({ shortcutsOpen: true }))
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    return [...sheet.querySelectorAll('kbd')].map((k) => k.textContent)
  } finally {
    window.matchMedia = mm
  }
}

it('in a browser tab, leaves out the keys the browser keeps: Ctrl+T, W, PgDn and PgUp', async () => {
  const keys = await sheetKeys()
  for (const key of ['Ctrl+T', 'Ctrl+W', 'Ctrl+PgDn', 'Ctrl+PgUp']) expect(keys).not.toContain(key)
  // Tabs still have keys of their own there.
  expect(keys).toContain('Alt+]')
  expect(keys).toContain('Alt+[')
})

it('in the installed app, lists those keys too', async () => {
  const keys = await sheetKeys(true)
  for (const key of ['Ctrl+T', 'Ctrl+W', 'Ctrl+PgDn', 'Ctrl+PgUp']) expect(keys).toContain(key)
})

it('gives each key one meaning', async () => {
  const store = initStore(createAppStore())
  render(<ShortcutsSheet />)
  act(() => store.getState().setUi({ shortcutsOpen: true }))
  const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
  const keys = (el: HTMLElement) => [...el.querySelectorAll('kbd')].map((k) => k.textContent)
  const editor = [
    ...keys(within(sheet).getByRole('region', { name: 'In the editor' })),
    ...keys(within(sheet).getByRole('region', { name: 'Formatting in Markdown notes' })),
  ]
  const commands = keys(sheet).slice(0, keys(sheet).length - editor.length)
  expect(new Set(commands).size).toBe(commands.length)
  // Only the ones the sheet says are the editor's in a code or Markdown note (Ctrl+/, Ctrl+B).
  expect(commands.filter((k) => editor.includes(k)).sort()).toEqual(['Ctrl+/', 'Ctrl+B'])
})

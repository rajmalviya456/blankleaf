/**
 * Settings → Appearance → Interface size: the app's own text (tabs, the notes list, the status
 * bar, menus, the command palette, dialogs and Settings, toasts) grows and shrinks with it, from
 * exactly what it is at M. The note's text keeps the editor's size. Sizes are read as a browser
 * works them out, from the real stylesheet, built by Tailwind for the classes on the page.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { compile } from 'tailwindcss'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { App } from '../app/App'
import { createAppStore, initStore } from '../store/store'
import { toast, toastStore } from '../ui/toast'

// The test setup leaves CSS out of imports, so read the file itself (tests run from the root).
const cwd = process.cwd()
const css = readFileSync(join(cwd, 'src/styles/index.css'), 'utf8')

let build: (classes: string[]) => string
beforeAll(async () => {
  const tailwind = join(cwd, 'node_modules/tailwindcss/index.css')
  const compiler = await compile(css, {
    base: join(cwd, 'src/styles'),
    // Tailwind itself. The font files the stylesheet also imports size nothing.
    loadStylesheet: async (id, base) =>
      id === 'tailwindcss'
        ? { path: tailwind, base: dirname(tailwind), content: readFileSync(tailwind, 'utf8') }
        : { path: id, base, content: '' },
  })
  build = compiler.build
})

/** The size `el`'s text is drawn at, in px, with the stylesheet for the classes on the page. */
function px(el: Element): number {
  const classes = new Set<string>()
  for (const node of document.querySelectorAll('[class]'))
    for (const c of node.getAttribute('class')!.split(/\s+/)) if (c) classes.add(c)
  const style = document.createElement('style')
  style.textContent = build([...classes])
  document.head.append(style)
  try {
    return parseFloat(getComputedStyle(el).fontSize)
  } finally {
    style.remove()
  }
}

function setup() {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content: 'A quiet page' })
  render(<App />)
  return { id, s: () => store.getState(), user: userEvent.setup() }
}

afterEach(() => {
  document.documentElement.removeAttribute('style')
  act(() => toastStore.getState().clear())
})

const SIZES = [
  ['S', 12],
  ['M', 13],
  ['L', 14],
  ['XL', 15],
] as const

describe.each(SIZES)('Interface size %s', (name, size) => {
  /** Text that is `atM` px at M (13px) is drawn at `atM` times this size over 13 here. */
  const expectSize = (el: Element, atM: number) => expect(px(el)).toBeCloseTo((atM * size) / 13, 3)

  it('chosen in Settings, sizes Settings itself', async () => {
    const { s, user } = setup()
    act(() => s().setUi({ settingsOpen: true }))
    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    const sizes = within(dialog).getByRole('radiogroup', { name: 'Interface size' })
    await user.click(within(sizes).getByRole('radio', { name }))
    expect(s().settings.uiFontSize).toBe(size)
    expectSize(within(dialog).getByRole('heading', { name: 'Settings' }), 14)
    expectSize(within(dialog).getByRole('heading', { name: 'Appearance' }), 11)
    expectSize(within(dialog).getByText('Interface size'), 12.5)
    expectSize(within(sizes).getByRole('radio', { name }), 12)
  })

  it('sizes the tabs, the notes list, the toolbar and the status bar', () => {
    const { s } = setup()
    act(() => s().updateSettings({ uiFontSize: size }))
    act(() => s().setSidebar({ open: true, panel: 'notes' }))
    expectSize(screen.getByRole('tab', { name: 'A quiet page' }), 12.5)
    expectSize(within(screen.getByRole('list', { name: 'Notes' })).getByText('A quiet page'), 12.5)
    expectSize(screen.getByRole('spinbutton', { name: 'Text size' }), 11.5)
    expectSize(screen.getByRole('contentinfo', { name: 'Status bar' }), 11)
  })

  it('sizes the menus, the command palette and toasts', async () => {
    const { s, user } = setup()
    act(() => s().updateSettings({ uiFontSize: size }))
    await user.click(screen.getByRole('button', { name: 'Font' }))
    expectSize(await screen.findByRole('menuitemradio', { name: 'Serif' }), 12.5)
    await user.keyboard('{Escape}')
    act(() => s().setUi({ paletteOpen: true, paletteMode: 'commands' }))
    const palette = await screen.findByRole('dialog', { name: 'Command palette' })
    expectSize(within(palette).getByRole('combobox'), 14)
    expectSize(within(palette).getAllByRole('option')[0], 13)
    act(() => void toast('Copied note text'))
    expectSize(screen.getByText('Copied note text'), 12.5)
  })

  it('leaves the note’s text at the editor’s size, or the note’s own', () => {
    const { id, s } = setup()
    act(() => s().updateSettings({ uiFontSize: size }))
    const text = document.querySelector('.cm-content')!
    expect(px(text)).toBe(14)
    act(() => s().setNoteFontSize(id, 20, false))
    expect(px(text)).toBe(20)
  })
})

describe('every text size follows a setting', () => {
  // The share dialogs and the shared-note view haven't moved over yet.
  // The share page too: it shows at the default size, and the sharer's dialogs follow the setting.
  const notYet: string[] = []
  /** A fixed size, or one of Tailwind's own: neither follows Interface size. */
  const FIXED = /(?<![\w-])text-(?:\[[\d.]+px\]|xs|base|lg|[2-9]?xl)(?![\w-])/g

  it('in the components, interface text is sized with text-ui-*', () => {
    const fixed = readdirSync(join(cwd, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('.test.'))
      .filter((file) => !notYet.some((dir) => file.startsWith(dir)))
      .flatMap((file) =>
        [...readFileSync(join(cwd, 'src', file), 'utf8').matchAll(FIXED)].map(
          (m) => `${file}: ${m[0]}`,
        ),
      )
    expect(fixed).toEqual([])
  })

  it('in the stylesheet, each size in px follows the interface or the editor', () => {
    const sizes = [...css.matchAll(/(?<![\w-])font(?:-size)?:\s*([^;]*\dpx[^;]*);/g)].map(
      (m) => m[1],
    )
    expect(sizes.length).toBeGreaterThan(0)
    expect(sizes.filter((v) => !/var\(--(?:ui-scale|editor-font-size)\)/.test(v))).toEqual([])
  })
})

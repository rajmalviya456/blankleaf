import { act, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import type { ShareRow } from '../../db/db'
import { createAppStore, initStore } from '../../store/store'
import type { ShareHost } from '../share/host'
import { setShareHost } from '../share/shareStore'
import { phoneStore } from './phoneStore'

let media: ReturnType<typeof stubMedia>
beforeEach(async () => {
  // The last test's unmount steps back over its history entries two of jsdom's tasks later:
  // let that land, then start on an entry of no sheet's, as a fresh page load does.
  await new Promise((r) => setImmediate(r))
  await new Promise((r) => setImmediate(r))
  history.replaceState(null, '')
  phoneStore.setState({ stack: [], previewByTab: {}, librarySection: 'notes' })
})
afterEach(() => {
  media?.restore()
  setShareHost(null)
})

function setup() {
  media = stubMedia({ phone: true, touch: true })
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, 'alpha')
  render(<App />)
  return { id }
}

function fakeShares(rows: ShareRow[]) {
  setShareHost({
    subscribe: () => () => {},
    active: () => rows,
    reconnecting: () => [],
    messageFor: () => '',
    stop: async () => {},
  } as unknown as ShareHost)
}
const share: ShareRow = {
  id: 'x',
  noteId: 'n',
  title: 'alpha',
  createdAt: Date.now(),
  expiresAt: Date.now() + 120_000,
  opens: 0,
  password: null,
} as ShareRow

describe('the phone Library and the keyboard', () => {
  it('ends above the keyboard, so Search and Notes results don’t run behind it', async () => {
    setup()
    act(() => phoneStore.getState().open('library'))
    const lib = await screen.findByRole('dialog', { name: 'Library' })
    const classes = lib.className.split(' ')
    expect(classes).toContain('bottom-[var(--kb,0px)]')
    expect(classes).toContain('pb-[max(0px,calc(env(safe-area-inset-bottom)-var(--kb,0px)))]')
    expect(classes).not.toContain('inset-0')
  })

  it('the sharing row’s countdown stays on one line, in figures of one width', async () => {
    setup()
    fakeShares([share])
    act(() => phoneStore.getState().open('library'))
    const lib = await screen.findByRole('dialog', { name: 'Library' })
    const row = within(lib).getByRole('button', { name: /^Sharing 1 note/ })
    const label = within(row).getByText(/^Sharing 1 note/)
    expect(label.tagName).toBe('SPAN')
    expect(label).toHaveClass('min-w-0', 'truncate', 'tabular-nums')
  })
})

describe('phone sheets', () => {
  it('the Tabs sheet’s footer buttons stay on one line, named as they read', async () => {
    setup()
    act(() => phoneStore.getState().open('tabs'))
    const sheet = await screen.findByRole('dialog', { name: 'Open tabs' })
    // Named by its words (WCAG 2.5.3), so saying “Reopen tab” finds it; the tooltip says more.
    const reopen = within(sheet).getByRole('button', { name: 'Reopen tab' })
    expect(reopen).toHaveTextContent(/^Reopen tab$/)
    expect(reopen).toHaveAttribute('title', 'Reopen closed tab')
    expect(reopen).toHaveClass('whitespace-nowrap')
    expect(within(sheet).getByRole('button', { name: 'New note' })).toHaveClass('whitespace-nowrap')
  })

  it('Note menu rows keep their label on one line', async () => {
    setup()
    act(() => phoneStore.getState().open('menu'))
    const menu = await screen.findByRole('dialog', { name: 'Note menu' })
    const labels = menu.querySelectorAll('button > span.flex-1')
    expect(labels.length).toBeGreaterThan(3)
    for (const label of labels) expect(label).toHaveClass('min-w-0', 'truncate')
  })

  it('the Shares sheet has room at its sides and 14px text on its 44px buttons', async () => {
    setup()
    fakeShares([share])
    act(() => phoneStore.getState().open('shares'))
    const sheet = await screen.findByRole('dialog', { name: 'Active shares' })
    expect(sheet).toHaveClass('px-2')
    for (const name of [/^Copy message for/, /^Stop sharing/])
      expect(within(sheet).getByRole('button', { name })).toHaveClass('max-sm:text-ui-14')
  })

  it('the Format sheet’s title looks like its sibling sheets’', async () => {
    setup()
    act(() => phoneStore.getState().open('format'))
    const sheet = await screen.findByRole('dialog', { name: 'Format' })
    expect(within(sheet).getByRole('heading', { name: 'Format' }).className).toBe(
      'px-3 pb-1 text-ui-12 font-semibold uppercase tracking-wider text-fg-faint',
    )
  })
})

// The tests leave the stylesheet out, so its rules are read as text.
describe('touch screens in the laptop layout', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
  /** The media query a rule for `selector` sits in. */
  const queryOf = (selector: RegExp) => {
    const at = css.search(selector)
    expect(at).toBeGreaterThan(-1)
    const open = css.lastIndexOf('@media', at)
    return css.slice(open, css.indexOf('{', open))
  }

  it('fields and the find box are 16px on any touch screen, so iOS doesn’t zoom into them', () => {
    expect(
      queryOf(/\n {2}input,\n {2}select,\n {2}textarea \{\n {4}font-size: max\(16px/),
    ).toContain('(any-pointer: coarse)')
    expect(queryOf(/\n {2}\.np-find-input \{/)).toContain('(any-pointer: coarse)')
  })

  it('a centred dialog moves up and shortens to stay above the keyboard', () => {
    const start = css.indexOf(":root[data-kb] [data-surface='dialog'] {")
    expect(start).toBeGreaterThan(-1)
    const rule = css.slice(start, css.indexOf('}', start))
    expect(rule).toMatch(/max-height: calc\(100dvh - var\(--kb\) - 2rem\)/)
    expect(rule).toMatch(/top: 1rem !important/)
  })
})

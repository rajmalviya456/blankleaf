/** Laptop layout polish: menus, key caps, dialogs and fields look and move as one. */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDb, type BlankleafDB } from '../../db/db'
import { saveVersion } from '../../db/versionsRepo'
import { registerStorage } from '../../store/dataReset'
import { createAppStore, initStore } from '../../store/store'
import { ShortcutsSheet } from '../../features/help/ShortcutsSheet'
import { HistoryDialog } from '../../features/history/HistoryDialog'
import { historyStore } from '../../features/history/historyStore'
import { LinkedFromMenu } from '../../features/links/LinkedFrom'
import { CommandPalette } from '../../features/palette/CommandPalette'
import { NotesList } from '../../features/sidebar/NotesList'
import { TabBar } from '../../features/tabs/TabBar'
import { TagsDialog } from '../../features/tags/TagsDialog'
import { tagsStore } from '../../features/tags/tagsStore'
import { OutlineMenu } from '../../features/toolbar/OutlineMenu'
import { StatusBar } from './StatusBar'

const HALO = 'focus:shadow-[0_0_0_3px_var(--accent-soft)]'

describe('status bar', () => {
  it('“Saved” and “Saving…” take the same room, so the bar doesn’t shift on each save', () => {
    const store = initStore(createAppStore())
    store.getState().newNote()
    render(<StatusBar />)
    const saved = screen.getByText('Saved')
    expect(saved).toHaveClass('min-w-[5.5em]')
    act(() => store.getState().setSaveStatus('saving'))
    expect(screen.getByText('Saving…')).toHaveClass('min-w-[5.5em]')
  })

  it('its More note settings menu is built like the other menus, with a Check tick', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote()
    render(<StatusBar />)
    await userEvent.click(screen.getByRole('button', { name: 'More note settings' }))
    const tags = await screen.findByRole('menuitem', { name: 'Tags…' })
    expect(tags).toHaveClass('data-[highlighted]:bg-accent-soft', 'py-1.5')
    expect(tags).not.toHaveClass('data-[highlighted]:bg-bg-hover')
    const wrap = screen.getByRole('menuitemcheckbox', { name: 'Wrap long lines' })
    expect(wrap).not.toHaveTextContent('✓')
    expect(wrap.querySelector('svg.lucide-check')).not.toBeNull()
  })
})

describe('outline menu', () => {
  it('rows match the menu pattern, and a long heading ends in “…”', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: '# Title\n\n## Part one' })
    render(<OutlineMenu noteId={id} className="" />)
    await userEvent.click(screen.getByRole('button', { name: 'Outline' }))
    const [title] = await screen.findAllByRole('menuitem')
    expect(title).toHaveClass('data-[highlighted]:bg-accent-soft')
    expect(title).not.toHaveClass('truncate')
    expect(screen.getByText('Title')).toHaveClass('min-w-0', 'truncate')
    const keep = screen.getByRole('menuitemcheckbox', { name: 'Keep open beside the note' })
    expect(keep).toHaveClass('data-[highlighted]:bg-accent-soft')
    expect(keep).not.toHaveTextContent('✓')
  })
})

describe('linked from menu', () => {
  it('rows match the menu pattern, and a long name ends in “…”', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ title: 'Journal', content: 'Journal\nworked on [[Plan]]' })
    const plan = store.getState().newNote({ title: 'Plan', content: 'the plan' })
    render(<LinkedFromMenu noteId={plan} />)
    await userEvent.click(screen.getByRole('button', { name: 'Linked from 1 note' }))
    const row = await screen.findByRole('menuitem', { name: 'Journal' })
    expect(row).toHaveClass('data-[highlighted]:bg-accent-soft')
    expect(row).not.toHaveClass('truncate')
    expect(within(row).getByText('Journal')).toHaveClass('min-w-0', 'truncate')
  })
})

describe('key caps', () => {
  it('the Shortcuts sheet draws every key in the interface font, at one size', async () => {
    const store = initStore(createAppStore())
    render(<ShortcutsSheet />)
    act(() => store.getState().setUi({ shortcutsOpen: true }))
    await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    const keys = [...document.querySelectorAll('kbd')]
    expect(keys.length).toBeGreaterThan(10)
    for (const k of keys) {
      expect(k).toHaveClass('font-ui', 'text-ui-11')
      expect(k).not.toHaveClass('font-sans')
      expect(k).not.toHaveClass('text-ui-10.5')
    }
  })

  it('the palette’s keys match them', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote()
    render(<CommandPalette />)
    act(() => store.getState().setUi({ paletteOpen: true }))
    await waitFor(() => expect(document.querySelectorAll('kbd').length).toBeGreaterThan(0))
    for (const k of document.querySelectorAll('kbd')) {
      expect(k).toHaveClass('font-ui', 'text-ui-11')
      expect(k).not.toHaveClass('font-sans')
    }
  })
})

describe('Shortcuts sheet', () => {
  it('keeps its header in place while the list scrolls, and its × lights up on hover', async () => {
    const store = initStore(createAppStore())
    render(<ShortcutsSheet />)
    act(() => store.getState().setUi({ shortcutsOpen: true }))
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(dialog).toHaveClass('flex', 'max-h-[84vh]', 'flex-col')
    expect(dialog).not.toHaveClass('overflow-y-auto')
    expect(dialog).not.toHaveClass('p-4')
    const close = within(dialog).getByRole('button', { name: 'Close' })
    expect(close).toHaveClass('hover:text-fg')
    expect(close.parentElement).toHaveClass('border-b', 'border-border', 'px-4', 'py-3')
    const scroller = within(dialog).getByRole('region', { name: 'In the editor' }).parentElement
    expect(scroller).toHaveClass('overflow-y-auto', 'p-4')
  })
})

describe('version history', () => {
  let db: BlankleafDB
  afterEach(async () => {
    act(() => historyStore.getState().close())
    registerStorage(null, null)
    db.close()
    await db.delete()
  })

  it('rows not chosen show a hover', async () => {
    db = openDb(`polish-${Math.random()}`)
    registerStorage(db, null)
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'now' })
    await saveVersion(db, id, 'first draft', Date.now() - 3_600_000)
    render(<HistoryDialog />)
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(2))
    for (const o of within(dialog).getAllByRole('option'))
      expect(o).toHaveClass('aria-[selected=false]:hover:bg-bg-hover')
  })
})

describe('buttons inside a hovered row', () => {
  it('the notes list trash button hovers to a colour the row doesn’t have', () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ title: 'Groceries', content: 'milk' })
    render(<NotesList />)
    const trash = screen.getByRole('button', { name: 'Move “Groceries” to Trash' })
    expect(trash).toHaveClass('hover:bg-bg-elev')
    expect(trash).not.toHaveClass('hover:bg-bg-hover')
  })

  it('a tab’s × hovers to a colour the tab doesn’t have', () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ title: 'Groceries', content: 'milk' })
    store.getState().newNote({ title: 'Work', content: 'plan' })
    const { container } = render(<TabBar />)
    // Groceries is behind (it greys on hover); Work is open, on the page's own background.
    const behind = container.querySelector('[aria-label="Close Groceries"]')
    expect(behind).toHaveClass('hover:bg-bg-elev')
    expect(behind).not.toHaveClass('hover:bg-bg-hover')
    expect(container.querySelector('[aria-label="Close Work"]')).toHaveClass('hover:bg-bg-hover')
  })
})

describe('text fields', () => {
  afterEach(() => act(() => tagsStore.getState().close()))

  it('the Tags field glows on focus like Search', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'x' })
    render(<TagsDialog />)
    act(() => tagsStore.getState().open(id))
    expect(await screen.findByRole('textbox', { name: 'Add a tag' })).toHaveClass(HALO)
  })

  it('every accent-bordered field has the same glow; the danger one follows the theme', () => {
    const files = [
      'features/sidebar/SearchPanel.tsx',
      // The share and live pad dialogs' fields.
      'features/share/copyParts.ts',
      'features/tags/TagsDialog.tsx',
      'features/lock/LockDialog.tsx',
      'features/goal/WordGoalDialog.tsx',
      'features/compare/CompareDialog.tsx',
      'features/backup/BackupPasswordDialog.tsx',
      'features/backup/ImportDialog.tsx',
      'features/symbols/SymbolPopover.tsx',
      'features/lock/LockedNote.tsx',
      'features/phone/FormatSheet.tsx',
      'ui/SizeInput.tsx',
    ]
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), 'src', f), 'utf8')
      const fields = src.match(/['"`][^'"`]*focus(?:-within)?:border-accent[^'"`]*['"`]/g) ?? []
      expect(fields.length, f).toBeGreaterThan(0)
      for (const c of fields)
        expect(c, f).toMatch(/focus(-within)?:shadow-\[0_0_0_3px_var\(--accent-soft\)\]/)
    }
    const data = readFileSync(
      join(process.cwd(), 'src/features/settings/sections/DataSection.tsx'),
      'utf8',
    )
    expect(data).not.toContain('rgb(212_60_75')
    expect(data).toContain(
      'focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--danger)_15%,transparent)]',
    )
  })
})

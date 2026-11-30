import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { Rail } from '../../app/layout/Rail'
import { SidePanel } from '../../app/layout/SidePanel'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { phoneStore } from '../phone/phoneStore'
import { searchNotes } from './search'

let n = 0
const note = (content: string, patch: Partial<Note> = {}): Note => ({
  ...newNoteDraft(5000 + n++, DEFAULT_SETTINGS),
  content,
  ...patch,
})

let media: ReturnType<typeof stubMedia> | undefined
beforeEach(() => phoneStore.setState({ stack: [], previewByTab: {}, librarySection: 'notes' }))
afterEach(() => {
  media?.restore()
  media = undefined
  window.getSelection()?.removeAllRanges()
  vi.restoreAllMocks()
})

/** The search panel beside the rail, as on a laptop, once it shows. */
async function panel() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const mk = (content: string) => {
    const id = s().newNote()
    s().updateContent(id, content)
    return id
  }
  render(
    <>
      <Rail />
      <SidePanel />
    </>,
  )
  act(() => s().setSidebar({ open: true, panel: 'search' }))
  await screen.findByRole('searchbox', { name: 'Search all notes' })
  return { s, mk, user: userEvent.setup() }
}

/** The whole app, with a Markdown note "Plan" shown as Preview and another note in front. */
function appWithPreview(phone = false) {
  if (phone) media = stubMedia({ phone: true, touch: true })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const plan = s().newNote({
    content: '# Plan\n\n' + 'Some filler text.\n\n'.repeat(60) + 'Then the needle is here.\n',
    mode: 'markdown',
    language: 'markdown',
  })
  s().setViewState(plan, { previewMode: 'preview' })
  s().newNote({ content: 'Other note' })
  // Only the match is somewhere down the page (jsdom lays nothing out).
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    return this.toString() === 'needle' ? new DOMRect(0, 900, 48, 18) : new DOMRect()
  })
  render(<App />)
  return { s, plan, user: userEvent.setup() }
}

async function openLibrarySearch() {
  act(() => phoneStore.getState().open('library'))
  const lib = await screen.findByRole('dialog', { name: 'Library' })
  if (phoneStore.getState().librarySection !== 'search')
    await userEvent.click(within(lib).getByRole('tab', { name: 'Search' }))
  return lib
}

describe('search ignores accents and how they were typed', () => {
  const joined = 'caf\u00e9' // é as one character
  const apart = 'cafe\u0301' // e, then the accent as a mark of its own

  it('"cafe" finds "café" either way, pointing at the whole word', () => {
    for (const word of [joined, apart]) {
      const content = `a ${word} to go`
      const [hit] = searchNotes([note(content)], 'cafe')
      expect(hit, JSON.stringify(word)).toBeDefined()
      expect(content.slice(hit.firstMatch, hit.firstMatchEnd)).toBe(word)
      expect(hit.snippet.slice(...hit.matchRanges[0])).toBe(word)
    }
  })

  it('a typed "café" finds one written with a separate accent, and the other way round', () => {
    expect(searchNotes([note(`a ${apart}`)], joined)).toHaveLength(1)
    expect(searchNotes([note(`a ${joined}`)], apart)).toHaveLength(1)
  })

  it('finds an accent inside a word, in the text and in the title', () => {
    expect(searchNotes([note('my r\u00e9sum\u00e9')], 'resume')).toHaveLength(1)
    const titled = note('nothing here', { title: 'R\u00e9sum\u00e9' })
    expect(searchNotes([titled], 'resume').map((r) => r.id)).toEqual([titled.id])
  })

  it('positions stay right after accents that fold away', () => {
    const content = 're\u0301sume\u0301 and then the needle'
    const [hit] = searchNotes([note(content)], 'needle')
    expect(hit.firstMatch).toBe(content.indexOf('needle'))
    expect(hit.firstMatchEnd).toBe(content.indexOf('needle') + 'needle'.length)
    expect(hit.snippet.slice(...hit.matchRanges[0])).toBe('needle')
  })

  it('opening the result selects the match as written in the note', async () => {
    const { s, mk, user } = await panel()
    const id = mk(`Menu\nthe ${apart} is open`)
    await user.type(screen.getByRole('searchbox', { name: 'Search all notes' }), 'cafe')
    await user.click(await screen.findByRole('button', { name: /^Menu/ }))
    const from = s().notes[id].content.indexOf(apart)
    expect(s().ui.reveal).toMatchObject({ noteId: id, from, to: from + apart.length })
  })
})

describe('match counts', () => {
  it('counts matches that don’t overlap, as Find does: "--" is in "----" twice', () => {
    expect(searchNotes([note('----')], '--')[0].count).toBe(2)
  })

  it('counts up to 9999, as Find does', () => {
    expect(searchNotes([note('a '.repeat(12_000))], 'a')[0].count).toBe(9999)
  })

  it('names each result by its title and how many matches it has', async () => {
    const { mk, user } = await panel()
    mk('Budget\nbudget one\nbudget two')
    mk('Plan\nbudget once')
    await user.type(screen.getByRole('searchbox', { name: 'Search all notes' }), 'budget')
    const budget = await screen.findByRole('button', { name: 'Budget, 3 matches' })
    expect(screen.getByRole('button', { name: 'Plan, 1 match' })).toBeInTheDocument()
    // The text around the match is read after the name, not run into it.
    expect(budget).toHaveAccessibleDescription(/budget one budget two/)
    // The number says what it counts when pointed at.
    expect(within(budget).getByText('3')).toHaveAttribute('title', '3 matches in this note')
  })

  it('shows 9999+ once it stops counting, as Find does', async () => {
    const { mk, user } = await panel()
    mk('Many\n' + 'a '.repeat(12_000))
    await user.type(screen.getByRole('searchbox', { name: 'Search all notes' }), 'a')
    const many = await screen.findByRole('button', { name: 'Many, 9999+ matches' })
    expect(within(many).getByText('9999+')).toBeInTheDocument()
  })
})

describe('opening a result in a note shown as Preview', () => {
  it('scrolls the preview to the match and selects it (laptop)', async () => {
    const { s, user } = appWithPreview()
    act(() => s().setSidebar({ open: true, panel: 'search' }))
    await user.type(await screen.findByRole('searchbox', { name: 'Search all notes' }), 'needle')
    const results = screen.getByRole('list', { name: 'Search results' })
    await user.click(await within(results).findByRole('button', { name: /^Plan/ }))
    const pane = await screen.findByRole('region', { name: 'Preview: Plan' })
    await waitFor(() => expect(window.getSelection()?.toString()).toBe('needle'))
    expect(pane.contains(window.getSelection()!.anchorNode)).toBe(true)
    expect(pane.scrollTop).toBeGreaterThan(0)
    // Used up: it doesn't come back the next time the note is shown.
    expect(s().ui.reveal).toBeNull()
  })

  it('scrolls the preview to the match and selects it (phone)', async () => {
    const { s, plan, user } = appWithPreview(true)
    const lib = await openLibrarySearch()
    await user.type(await within(lib).findByRole('searchbox'), 'needle')
    const results = within(lib).getByRole('list', { name: 'Search results' })
    await user.click(await within(results).findByRole('button', { name: /^Plan/ }))
    expect(s().session.activeTabId).toBe(plan)
    const pane = await screen.findByRole('region', { name: 'Preview: Plan' })
    await waitFor(() => expect(window.getSelection()?.toString()).toBe('needle'))
    expect(pane.scrollTop).toBeGreaterThan(0)
    expect(s().ui.reveal).toBeNull()
  })

  it('shows the words where they were found when the note has them more than once', async () => {
    const { s, plan } = appWithPreview()
    act(() => s().setActive(plan))
    const pane = await screen.findByRole('region', { name: 'Preview: Plan' })
    await waitFor(() => expect(pane.querySelector('article')).toHaveTextContent('needle'))
    const content = s().notes[plan].content
    act(() => s().updateContent(plan, `${content}\nA second needle, further down.\n`))
    const second = s().notes[plan].content.lastIndexOf('needle')
    act(() => s().reveal(plan, second, second + 'needle'.length))
    await waitFor(() => expect(window.getSelection()?.toString()).toBe('needle'))
    expect(window.getSelection()!.anchorNode?.textContent).toContain('A second needle')
  })
})

describe('the search is kept until cleared', () => {
  it('survives closing and opening the side panel (Cmd+B twice)', async () => {
    const { s, mk, user } = await panel()
    mk('the needle is here')
    await user.type(screen.getByRole('searchbox', { name: 'Search all notes' }), 'needle')
    await screen.findByRole('button', { name: /needle/ })
    act(() => s().toggleSidebar())
    act(() => s().toggleSidebar())
    expect(screen.getByRole('searchbox', { name: 'Search all notes' })).toHaveValue('needle')
    expect(await screen.findByRole('button', { name: /needle/ })).toBeInTheDocument()
  })

  it('survives opening a result from the phone Library', async () => {
    media = stubMedia({ phone: true, touch: true })
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const target = s().newNote({ content: 'the needle is here' })
    s().newNote({ content: 'Other note' })
    const user = userEvent.setup()
    render(<App />)
    let lib = await openLibrarySearch()
    await user.type(await within(lib).findByRole('searchbox'), 'needle')
    await user.click(await within(lib).findByRole('button', { name: /needle/ }))
    expect(s().session.activeTabId).toBe(target)
    expect(phoneStore.getState().stack).toEqual([])
    lib = await openLibrarySearch()
    expect(within(lib).getByRole('searchbox')).toHaveValue('needle')
    expect(await within(lib).findByRole('button', { name: /needle/ })).toBeInTheDocument()
  })

  it('is gone once cleared', async () => {
    const { s, mk, user } = await panel()
    mk('the needle is here')
    const box = screen.getByRole('searchbox', { name: 'Search all notes' })
    await user.type(box, 'needle{Escape}')
    expect(box).toHaveValue('')
    act(() => s().toggleSidebar())
    act(() => s().toggleSidebar())
    expect(screen.getByRole('searchbox', { name: 'Search all notes' })).toHaveValue('')
  })
})

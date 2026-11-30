import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  __setLockIterations,
  LOCK_ITERATIONS,
  newLockKey,
  seal,
} from '../../features/lock/lockCrypto'
import { LockedNote } from '../../features/lock/LockedNote'
import * as counting from '../../lib/textStats'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { stubMedia } from '../../../tests/media'
import { App } from '../App'
import { StatusBar } from './StatusBar'

function setup() {
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, 'one two\nthree')
  render(<StatusBar />)
  return { id, s: () => store.getState() }
}

describe('StatusBar', () => {
  it('shows position, counts, mode and wrap for the active note', () => {
    const { id, s } = setup()
    act(() => s().setViewState(id, { head: 10 }))
    const bar = screen.getByRole('contentinfo', { name: /status bar/i })
    expect(bar).toHaveTextContent('Ln 2, Col 3')
    expect(bar).toHaveTextContent('3 words')
    expect(bar).toHaveTextContent('13 chars')
    expect(bar).toHaveTextContent('Plain text')
    expect(bar).toHaveTextContent('Wrap: on')
  })

  it('counts the selection while text is selected', () => {
    const { id, s } = setup()
    const bar = screen.getByRole('contentinfo', { name: /status bar/i })
    expect(bar).not.toHaveTextContent('selected')
    act(() => s().setViewState(id, { anchor: 0, head: 7 }))
    expect(bar).toHaveTextContent('2 words, 7 chars selected')
    act(() => s().setViewState(id, { anchor: 7, head: 7 }))
    expect(bar).not.toHaveTextContent('selected')
  })

  it('shows the save state', () => {
    const { s } = setup()
    expect(screen.getByText('Saved')).toBeInTheDocument()
    act(() => s().setSaveStatus('saving'))
    expect(screen.getByText('Saving…')).toBeInTheDocument()
    act(() => s().setSaveStatus('error', 'Quota exceeded'))
    expect(screen.getByRole('button', { name: 'Not saved' })).toBeInTheDocument()
  })

  it('“Not saved” is a button that says why, from the keyboard or a tap', async () => {
    const { s } = setup()
    toastStore.getState().clear()
    act(() => s().setSaveStatus('error', 'Storage is full'))
    const button = screen.getByRole('button', { name: /not saved/i })
    const user = userEvent.setup()
    act(() => button.focus())
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual(['Storage is full'])
    await user.click(button)
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe('Storage is full')
  })

  it('pressing “Not saved” again says why again, in the same one toast', async () => {
    const { s } = setup()
    toastStore.getState().clear()
    act(() => s().setSaveStatus('error', 'Storage is full'))
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: 'Not saved' })
    await user.click(button)
    const first = toastStore.getState().toasts[0]
    await user.click(button)
    await user.click(button)
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual(['Storage is full'])
    // Shown again: said again, and its time starts again.
    expect(toastStore.getState().toasts[0]).not.toBe(first)
  })

  it('is empty of note info when no tab is open', () => {
    initStore(createAppStore())
    render(<StatusBar />)
    expect(screen.queryByText(/Ln /)).toBeNull()
  })

  it('wrap label toggles wrap for the note', async () => {
    const { id, s } = setup()
    const { default: userEvent } = await import('@testing-library/user-event')
    await userEvent.click(screen.getByRole('button', { name: /wrap: on/i }))
    expect(s().notes[id].wrap).toBe(false)
  })

  it('names its buttons in plain words, with curly apostrophes', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Add tags' })).toHaveAttribute(
      'title',
      'Edit this note’s tags',
    )
    expect(screen.getByRole('button', { name: /wrap: on/i })).toHaveAttribute(
      'title',
      'Wrap long lines',
    )
  })

  it('says when code colours are off for a long note', () => {
    const { id, s } = setup()
    act(() => s().updateContent(id, 'x'.repeat(2_000_001)))
    expect(screen.getByText('Long note · colours off')).toHaveAttribute(
      'title',
      'Code colours are off so typing stays fast',
    )
  })

  it('share button opens the share dialog for the active note', async () => {
    const { id } = setup()
    const { shareStore } = await import('../../features/share/shareStore')
    const { default: userEvent } = await import('@testing-library/user-event')
    await userEvent.click(screen.getByRole('button', { name: /share note/i }))
    expect(shareStore.getState().dialogNoteId).toBe(id)
    act(() => shareStore.getState().close())
  })

  it('History button opens version history for the active note', async () => {
    const { id } = setup()
    const { historyStore } = await import('../../features/history/historyStore')
    await userEvent.click(screen.getByRole('button', { name: 'Version history' }))
    expect(historyStore.getState().noteId).toBe(id)
    act(() => historyStore.getState().close())
  })

  it('narrow windows find version history in the More note settings menu', async () => {
    const { id } = setup()
    const { historyStore } = await import('../../features/history/historyStore')
    await userEvent.click(screen.getByRole('button', { name: 'More note settings' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Version history…' }))
    expect(historyStore.getState().noteId).toBe(id)
    act(() => historyStore.getState().close())
  })

  it('has no History button for a locked note', () => {
    const { id, s } = setup()
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    expect(screen.queryByRole('button', { name: 'Version history' })).toBeNull()
  })
})

describe('StatusBar counts', () => {
  const counts = () => screen.getByRole('group', { name: 'Position and counts' })

  it('says 1 word and 1 char, not 1 words', () => {
    initStore(createAppStore()).getState().newNote({ content: 'a' })
    render(<StatusBar />)
    expect(counts()).toHaveTextContent('1 word · 1 char · 1 min read')
  })

  // Selecting all of a long note and counting it again at every redraw would slow everything.
  it('counts a selection once, not again each time the bar redraws', () => {
    const { id, s } = setup()
    const selection = vi.spyOn(counting, 'selectionStats')
    try {
      act(() => s().setViewState(id, { anchor: 0, head: 7 }))
      expect(counts()).toHaveTextContent('2 words, 7 chars selected')
      selection.mockClear()
      // Something else in the bar changes.
      const spelling = screen.getByRole('button', { name: /^Spelling/ })
      const was = spelling.textContent
      act(() => s().toggleSpellcheck())
      expect(spelling.textContent).not.toBe(was)
      expect(counts()).toHaveTextContent('2 words, 7 chars selected')
      expect(selection).not.toHaveBeenCalled()
    } finally {
      selection.mockRestore()
    }
  })

  it('puts thousands separators in every number', () => {
    initStore(createAppStore())
      .getState()
      .newNote({ content: 'word '.repeat(250_000) })
    render(<StatusBar />)
    expect(counts()).toHaveTextContent('250,000 words · 1,250,000 chars · 1,250 min read')
  })

  it('doesn’t count Markdown’s marks as words', () => {
    initStore(createAppStore())
      .getState()
      .newNote({ content: '# Title\n\n- first item\n- [x] done\n1. one' })
    render(<StatusBar />)
    expect(counts()).toHaveTextContent('5 words')
  })

  it('above the size limit, a selection shows its characters only, as the total does', () => {
    const { id, s } = setup()
    const big = 'word '.repeat(420_000)
    act(() => s().updateContent(id, big))
    act(() => s().setViewState(id, { anchor: 0, head: big.length }))
    expect(counts()).toHaveTextContent('2,100,000 chars selected')
    expect(counts()).not.toHaveTextContent(/words, .* selected/)
  })

  it('counts every range of a selection, as when Cmd+D adds the next match', () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'alpha beta gamma' })
    render(<App />)
    const view = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
    const { range } = EditorSelection
    act(() => view.dispatch({ selection: EditorSelection.create([range(0, 5), range(11, 16)], 1) }))
    expect(counts()).toHaveTextContent('2 words, 10 chars selected')
    // Back to one range, the count follows it.
    act(() => view.dispatch({ selection: { anchor: 6, head: 10 } }))
    expect(counts()).toHaveTextContent('1 word, 4 chars selected')
    // Only the main range is kept with the note's session: it's what comes back.
    act(() => view.dispatch({ selection: EditorSelection.create([range(0, 5), range(11, 16)], 1) }))
    expect(store.getState().session.perTab[store.getState().session.activeTabId!]).toMatchObject({
      anchor: 11,
      head: 16,
    })
    expect(JSON.stringify(store.getState().session)).not.toContain('ranges')
  })
})

describe('StatusBar for a locked note', () => {
  beforeAll(() => __setLockIterations(1000))
  afterAll(() => __setLockIterations(LOCK_ITERATIONS))

  it('counts the text while it’s unlocked, and shows no counts while it’s locked', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const id = s().newNote({ content: 'one two three' })
    const sealed = await seal(await newLockKey('correct horse', id), 'one two three')
    act(() => s().applyLock(id, sealed, 'Locked note'))
    const user = userEvent.setup()
    const { container } = render(
      <>
        <LockedNote noteId={id} />
        <StatusBar />
      </>,
    )
    const bar = screen.getByRole('contentinfo', { name: 'Status bar' })
    const counts = () => within(bar).queryByRole('group', { name: 'Position and counts' })
    expect(counts()).toBeNull()

    await user.type(screen.getByLabelText('Password'), 'correct horse{Enter}')
    await screen.findByRole('button', { name: 'Lock now' })
    await waitFor(() => expect(counts()).toHaveTextContent('3 words · 13 chars'))
    expect(counts()).toHaveTextContent('Ln 1, Col 1')
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
    act(() => view.dispatch({ changes: { from: 13, insert: ' four' }, selection: { anchor: 18 } }))
    await waitFor(() => expect(counts()).toHaveTextContent('Ln 1, Col 19'))
    expect(counts()).toHaveTextContent('4 words · 18 chars')
    act(() => view.dispatch({ selection: { anchor: 0, head: 7 } }))
    expect(counts()).toHaveTextContent('2 words, 7 chars selected')
    // Every range of a selection with several (Cmd+D), as for any note.
    act(() =>
      view.dispatch({
        selection: EditorSelection.create([
          EditorSelection.range(0, 3),
          EditorSelection.range(14, 18),
        ]),
      }),
    )
    expect(counts()).toHaveTextContent('2 words, 7 chars selected')
    act(() => view.dispatch({ selection: { anchor: 4, head: 7 } }))
    expect(counts()).toHaveTextContent('1 word, 3 chars selected')

    await user.click(screen.getByRole('button', { name: 'Lock now' }))
    expect(counts()).toBeNull()
    expect(bar).not.toHaveTextContent('words')
  })
})

describe('StatusBar for assistive tech', () => {
  it('groups its items so they read, and look, as a few clear sets', () => {
    const { id, s } = setup()
    act(() => s().setNoteMode(id, 'markdown'))
    const bar = screen.getByRole('contentinfo', { name: 'Status bar' })
    const view = within(bar).getByRole('group', { name: 'Format and view' })
    expect(within(view).getByRole('radiogroup', { name: 'View' })).toBeInTheDocument()
    const counts = within(bar).getByRole('group', { name: 'Position and counts' })
    expect(counts).toHaveTextContent('words')
    const settings = within(bar).getByRole('group', { name: 'Note settings' })
    expect(within(settings).getByRole('button', { name: /^Spelling/ })).toBeInTheDocument()
    expect(within(settings).getByRole('button', { name: /^Live Markdown/ })).toBeInTheDocument()
    const actions = within(bar).getByRole('group', { name: 'Note actions' })
    expect(within(actions).getByRole('button', { name: 'Version history' })).toBeInTheDocument()
    expect(within(actions).getByRole('button', { name: 'Share note' })).toBeInTheDocument()
  })

  it('is a footer with buttons, and announces only save problems (not every save)', () => {
    const { s } = setup()
    const bar = screen.getByRole('contentinfo', { name: 'Status bar' })
    expect(bar).not.toHaveAttribute('role', 'status')
    const status = within(bar).getByRole('status', { name: 'Save status' })
    // Saving happens after every pause in typing: saying so each time would be noise.
    act(() => s().setSaveStatus('saving'))
    expect(status).toHaveTextContent('')
    act(() => s().setSaveStatus('saved'))
    expect(status).toHaveTextContent('')
    act(() => s().setSaveStatus('error', 'Disk full'))
    // With the reason, which is otherwise shown only when “Not saved” is pressed.
    expect(status).toHaveTextContent('Not saved: Disk full')
    // A new reason is heard too.
    act(() => s().setSaveStatus('error', 'Storage is full'))
    expect(status).toHaveTextContent('Not saved: Storage is full')
    // Once saving works again, that's worth hearing too.
    act(() => s().setSaveStatus('saved'))
    expect(status).toHaveTextContent('Saved')
    act(() => s().setSaveStatus('saving'))
    expect(status).toHaveTextContent('')
    // The visible state is still there for everyone.
    expect(bar).toHaveTextContent('Saving…')
  })
})

describe('StatusBar with two notes side by side', () => {
  it('describes the note being edited, including the side note', () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const side = s().newNote({ content: 'one two three four five' })
    s().newNote({ content: 'main' })
    s().setSplitNote(side)
    render(<StatusBar />)
    const bar = screen.getByRole('contentinfo', { name: 'Status bar' })
    expect(bar).toHaveTextContent('1 word')
    act(() => s().setUi({ sideFocused: true }))
    expect(bar).toHaveTextContent('5 words')
  })
})

describe('StatusBar on narrower windows', () => {
  it('a … menu reaches the settings that don’t fit', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const id = s().newNote({ content: 'one two' })
    render(<StatusBar />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'More note settings' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Spell check' }))
    expect(s().settings.spellcheck).toBe(true)
    await user.click(screen.getByRole('button', { name: 'More note settings' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Wrap long lines' }))
    expect(s().notes[id].wrap).toBe(false)
    await user.click(screen.getByRole('button', { name: 'More note settings' }))
    expect(await screen.findByRole('menuitem', { name: 'Tags…' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Word goal…' })).toBeInTheDocument()
  })
})

describe('StatusBar on touch screens', () => {
  it('its view switch, … menu and “Not saved” are 44px, as fingers need', () => {
    const media = stubMedia({ touch: true })
    try {
      const { id, s } = setup()
      act(() => s().setNoteMode(id, 'markdown'))
      act(() => s().setSaveStatus('error', 'Storage is full'))
      for (const name of ['Edit', 'Split', 'Preview'])
        expect(screen.getByRole('radio', { name }).className).toMatch(/\bmin-h-11\b/)
      expect(screen.getByRole('button', { name: 'More note settings' }).className).toMatch(
        /\bsize-11\b/,
      )
      for (const name of ['Not saved', 'Share note'])
        expect(screen.getByRole('button', { name }).className).toMatch(/\bmin-h-11\b/)
    } finally {
      media.restore()
    }
  })

  it('they stay small with a mouse', () => {
    const media = stubMedia({ touch: false })
    try {
      const { id, s } = setup()
      act(() => s().setNoteMode(id, 'markdown'))
      expect(screen.getByRole('radio', { name: 'Edit' }).className).not.toMatch(/\bmin-h-11\b/)
      expect(screen.getByRole('button', { name: 'More note settings' }).className).not.toMatch(
        /\bsize-11\b/,
      )
    } finally {
      media.restore()
    }
  })
})

describe('StatusBar: the Edit/Split/Preview switch', () => {
  function markdown() {
    const { id, s } = setup()
    act(() => s().setNoteMode(id, 'markdown'))
    const radio = (name: string) => screen.getByRole('radio', { name })
    const radios = () =>
      within(screen.getByRole('radiogroup', { name: 'View' })).getAllByRole('radio')
    return { id, s, radio, radios }
  }

  // The chosen view's fill is barely lighter than the track: its edge shows it (3:1), as in
  // Settings.
  it('the chosen view shows an edge (3:1), not only a lighter fill', () => {
    const { radios } = markdown()
    for (const r of radios()) {
      if (r.getAttribute('aria-checked') === 'true')
        expect(r).toHaveClass('ring-1', 'ring-border-field')
      else expect(r).not.toHaveClass('ring-border-field')
    }
  })

  it('is one Tab stop: the view chosen', () => {
    const { id, s, radios } = markdown()
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1])
    act(() => s().setViewState(id, { previewMode: 'preview' }))
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, -1, 0])
  })

  it('the arrow keys move along it and choose, round from either end', async () => {
    const { id, s, radio } = markdown()
    const user = userEvent.setup()
    const view = () => s().session.perTab[id]?.previewMode
    act(() => radio('Edit').focus())
    await user.keyboard('{ArrowRight}')
    expect(view()).toBe('split')
    expect(radio('Split')).toHaveFocus()
    expect(radio('Split')).toBeChecked()
    await user.keyboard('{ArrowDown}')
    expect(view()).toBe('preview')
    await user.keyboard('{ArrowRight}')
    expect(view()).toBe('edit')
    expect(radio('Edit')).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(view()).toBe('preview')
    expect(radio('Preview')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(view()).toBe('split')
    expect(radio('Split')).toHaveFocus()
  })

  it('isn’t shown for a locked note, which shows only as its lock screen', () => {
    const { id, s } = markdown()
    expect(screen.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument()
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    expect(s().notes[id].mode).toBe('markdown')
    expect(screen.queryByRole('radiogroup', { name: 'View' })).toBeNull()
  })
})

describe('StatusBar: live Markdown switch', () => {
  it('shows for Markdown notes and turns live Markdown on for every note', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const id = s().newNote({ content: '# hi' })
    act(() => s().setLanguage(id, 'markdown'))
    render(<StatusBar />)
    const user = userEvent.setup()
    expect(s().settings.liveMarkdown).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Live Markdown: off' }))
    expect(s().settings.liveMarkdown).toBe(true)
    expect(screen.getByRole('button', { name: 'Live Markdown: on' })).toBeInTheDocument()
  })

  it('is hidden for plain notes', () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'plain' })
    render(<StatusBar />)
    expect(screen.queryByRole('button', { name: /^Live Markdown/ })).toBeNull()
  })
})

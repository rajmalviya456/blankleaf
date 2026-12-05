import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView } from '@codemirror/view'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, getStore, initStore } from '../../store/store'
import { padStore } from '../pad/padStore'
import * as Y from 'yjs'
import { servePad } from '../../../tests/pad'
import { createPadDoc, padText } from '../pad/doc'
import { setPadCollabLoader } from '../pad/padCollab'
import { Editor } from '../editor/Editor'
import { phoneStore } from '../phone/phoneStore'
import { Toolbar } from './Toolbar'
import { toastStore } from '../../ui/toast'
import { COMMANDS } from '../../commands/registry'
import { EDITOR_FONT_MAX, EDITOR_FONT_MIN } from '../../domain/defaults'

function setup(content: string, markdown: boolean) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, content)
  if (markdown) store.getState().setNoteMode(id, 'markdown')
  const utils = render(
    <>
      <Toolbar noteId={id} />
      <Editor noteId={id} />
    </>,
  )
  const view = EditorView.findFromDOM(utils.container.querySelector('.cm-editor') as HTMLElement)!
  return { store, id, view, s: () => store.getState() }
}

describe('Toolbar', () => {
  it('has a live pad button next to Share, naming what it does for this note', () => {
    const { s, id } = setup('x', false)
    const share = screen.getByRole('button', { name: 'Share via link…' })
    const pad = screen.getByRole('button', { name: 'Start live pad…' })
    expect(share.nextElementSibling).toBe(pad)
    fireEvent.click(pad)
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'start' })
    act(() => {
      padStore.getState().close()
      const note = s().notes[id]
      getStore().setState({
        notes: { ...s().notes, [id]: { ...note, pad: { id: 'p', role: 'owner', state: 'live' } } },
      })
    })
    expect(screen.getByRole('button', { name: 'Live: Stop live pad…' })).toBeInTheDocument()
    act(() => {
      const note = s().notes[id]
      getStore().setState({
        notes: { ...s().notes, [id]: { ...note, pad: { id: 'p', role: 'guest', state: 'live' } } },
      })
    })
    expect(screen.getByRole('button', { name: 'Live: Leave pad…' })).toBeInTheDocument()
  })

  it('keeps Move to Trash apart from the other note actions', () => {
    setup('x', false)
    const trash = screen.getByRole('button', { name: 'Move to Trash' })
    expect(trash.previousElementSibling).toHaveAttribute('data-separator')
  })

  it('Markdown notes get formatting, not the text tools', () => {
    setup('x', true)
    expect(screen.getByRole('button', { name: 'Bold' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change case' })).toBeNull()
  })

  it('shows the formatting key in the tooltip only once the note is Markdown', () => {
    const { s, id } = setup('x', false)
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('title', 'Bold')
    act(() => s().setNoteMode(id, 'markdown'))
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('title', 'Bold (Ctrl+B)')
    expect(screen.getByRole('button', { name: 'Link' })).toHaveAttribute(
      'title',
      'Link (Ctrl+Shift+K)',
    )
  })

  it('plain-text notes get formatting and the text tools', () => {
    setup('x', false)
    expect(screen.getByRole('button', { name: 'Bold' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change case' })).toBeInTheDocument()
  })

  it('code and log notes keep only the text tools', () => {
    const { s, id } = setup('x = 1', false)
    act(() => s().setLanguage(id, 'python'))
    expect(screen.queryByRole('button', { name: 'Bold' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Change case' })).toBeInTheDocument()
  })

  it('formatting a plain-text note switches it to Markdown, with Undo', async () => {
    const user = userEvent.setup()
    const { view, id, s } = setup('ship tabs', false)
    act(() => view.dispatch({ selection: { anchor: 5, head: 9 } }))
    await user.click(screen.getByRole('button', { name: 'Bold' }))
    expect(s().notes[id].content).toBe('ship **tabs**')
    expect(s().notes[id].mode).toBe('markdown')
    const t = toastStore.getState().toasts.at(-1)!
    expect(t.msg).toBe('Switched this note to Markdown')
    act(() => t.action!.run())
    expect(s().notes[id].mode).toBe('plain')
    expect(s().notes[id].content).toBe('ship tabs') // the markers go too
  })

  it('formatting a note set to Plain text makes its format Markdown, and Undo puts it back', async () => {
    const user = userEvent.setup()
    const { view, id, s } = setup('ship tabs', false)
    act(() => s().setLanguage(id, 'plaintext'))
    act(() => view.dispatch({ selection: { anchor: 5, head: 9 } }))
    await user.click(screen.getByRole('button', { name: 'Bold' }))
    expect(s().notes[id].mode).toBe('markdown')
    expect(s().notes[id].language).toBe('markdown')
    act(() => toastStore.getState().toasts.at(-1)!.action!.run())
    expect(s().notes[id].mode).toBe('plain')
    expect(s().notes[id].language).toBe('plaintext')
  })

  it('Normal text on a plain note with no heading leaves it a plain note, with no message', async () => {
    const user = userEvent.setup()
    const { id, s } = setup('ship tabs', false)
    act(() => toastStore.getState().clear())
    await user.click(screen.getByRole('button', { name: 'Heading' }))
    await user.click(await screen.findByRole('menuitem', { name: /Normal text/ }))
    expect(s().notes[id].mode).toBe('plain')
    expect(s().notes[id].content).toBe('ship tabs')
    expect(toastStore.getState().toasts).toEqual([])
    // Its text tools stay.
    expect(screen.getByRole('button', { name: 'Change case' })).toBeInTheDocument()
  })

  it('Undo on the Markdown switch keeps later typing', async () => {
    const user = userEvent.setup()
    const { view, id, s } = setup('ship tabs', false)
    act(() => view.dispatch({ selection: { anchor: 5, head: 9 } }))
    await user.click(screen.getByRole('button', { name: 'Bold' }))
    act(() => view.dispatch({ changes: { from: 0, insert: '>' } }))
    act(() => toastStore.getState().toasts.at(-1)!.action!.run())
    expect(s().notes[id].mode).toBe('plain')
    expect(s().notes[id].content).toBe('>ship **tabs**')
  })

  it('a text size can be typed: Enter applies it, clamped to 10–72', async () => {
    const user = userEvent.setup()
    const { s, id } = setup('x', false)
    const field = screen.getByRole('spinbutton', { name: 'Text size' })
    await user.clear(field)
    await user.type(field, '40{Enter}')
    expect(s().notes[id].fontSize).toBe(40)
    await user.clear(field)
    await user.type(field, '500{Enter}')
    expect(s().notes[id].fontSize).toBe(72)
    expect(s().settings.editorFontSize).toBe(14)
    expect(field).toHaveValue(72)
  })

  it('bolds the selection and saves it to the note', async () => {
    const user = userEvent.setup()
    const { view, id, s } = setup('ship tabs', true)
    act(() => view.dispatch({ selection: { anchor: 5, head: 9 } }))
    await user.click(screen.getByRole('button', { name: 'Bold' }))
    expect(s().notes[id].content).toBe('ship **tabs**')
  })

  it('changes this note’s text size within bounds', async () => {
    const user = userEvent.setup()
    const { s, id } = setup('x', false)
    const before = s().settings.editorFontSize
    await user.click(screen.getByRole('button', { name: 'Larger text' }))
    expect(s().notes[id].fontSize).toBe(before + 1)
    expect(s().settings.editorFontSize).toBe(before)
    act(() => s().setNoteFontSize(id, 72, false))
    expect(screen.getByRole('button', { name: 'Larger text' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('picks a font for this note only, and can go back to the Settings one', async () => {
    const user = userEvent.setup()
    const { s, id, view } = setup('x', false)
    await user.click(screen.getByRole('button', { name: 'Font' }))
    await user.click(await screen.findByRole('menuitemradio', { name: 'Serif' }))
    expect(s().notes[id].font).toBe('serif')
    expect(s().settings.editorFont).toBe('mono')
    expect(view.dom.closest('[style]')?.getAttribute('style')).toContain('--font-serif')
    await user.click(screen.getByRole('button', { name: 'Font' }))
    await user.click(await screen.findByRole('menuitemradio', { name: /Same as Settings/ }))
    expect(s().notes[id].font).toBeUndefined()
  })

  it('sorts lines from the Line tools menu', async () => {
    const user = userEvent.setup()
    const { id, s } = setup('b\na', false)
    await user.click(screen.getByRole('button', { name: 'Line tools' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Sort lines A→Z' }))
    await waitFor(() => expect(s().notes[id].content).toBe('a\nb'))
  })

  it('enables undo and redo only when there is history', async () => {
    const user = userEvent.setup()
    const { view } = setup('abc', false)
    const undoBtn = () => screen.getByRole('button', { name: 'Undo' })
    const redoBtn = () => screen.getByRole('button', { name: 'Redo' })
    expect(undoBtn()).toHaveAttribute('aria-disabled', 'true')
    expect(redoBtn()).toHaveAttribute('aria-disabled', 'true')
    act(() => view.dispatch({ changes: { from: 3, insert: 'd' } }))
    expect(undoBtn()).not.toHaveAttribute('aria-disabled')
    expect(redoBtn()).toHaveAttribute('aria-disabled', 'true')
    await user.click(undoBtn())
    expect(undoBtn()).toHaveAttribute('aria-disabled', 'true')
    expect(redoBtn()).not.toHaveAttribute('aria-disabled')
  })

  it('on a live pad note, Undo takes back only my own edit and Redo comes back', async () => {
    const user = userEvent.setup()
    const store = initStore(createAppStore())
    const id = store.getState().newNote({
      content: 'middle',
      pad: { id: 'p1', role: 'owner', state: 'live' },
    })
    const doc = createPadDoc({ content: 'middle', title: '', language: 'auto', mode: 'plain' })
    const pad = servePad(store, id, doc)
    try {
      const utils = render(
        <>
          <Toolbar noteId={id} />
          <Editor noteId={id} />
        </>,
      )
      const view = EditorView.findFromDOM(
        utils.container.querySelector('.cm-editor') as HTMLElement,
      )!
      await waitFor(() => expect(view.state.readOnly).toBe(false))
      const undoBtn = () => screen.getByRole('button', { name: 'Undo' })
      const redoBtn = () => screen.getByRole('button', { name: 'Redo' })
      act(() => view.dispatch({ changes: { from: 0, insert: 'mine ' }, userEvent: 'input.type' }))
      // Someone else's edit, arriving from the pad.
      act(() => void Y.transact(doc, () => padText(doc).insert(11, ' theirs'), 'remote'))
      expect(view.state.doc.toString()).toBe('mine middle theirs')
      await waitFor(() => expect(undoBtn()).not.toHaveAttribute('aria-disabled'))
      await user.click(undoBtn())
      expect(view.state.doc.toString()).toBe('middle theirs')
      // With nothing else typed, Redo is on at once.
      await waitFor(() => expect(redoBtn()).not.toHaveAttribute('aria-disabled'))
      await user.click(redoBtn())
      expect(view.state.doc.toString()).toBe('mine middle theirs')
    } finally {
      pad.dispose()
      setPadCollabLoader(null)
    }
  })

  it('Undo and Redo keep keyboard focus once there’s nothing left to do', async () => {
    const user = userEvent.setup()
    const { view } = setup('abc', false)
    act(() => view.dispatch({ changes: { from: 3, insert: 'd' } }))
    const undoBtn = screen.getByRole('button', { name: 'Undo' })
    const redoBtn = screen.getByRole('button', { name: 'Redo' })
    act(() => undoBtn.focus())
    await user.keyboard('{Enter}')
    expect(view.state.doc.toString()).toBe('abc')
    // Browsers drop focus to the page from a button that becomes disabled (jsdom doesn't), so
    // these only say they're off.
    expect(undoBtn).toHaveFocus()
    expect(undoBtn).toBeEnabled()
    expect(undoBtn).toHaveAttribute('aria-disabled', 'true')
    await user.keyboard('{Enter}')
    expect(view.state.doc.toString()).toBe('abc')
    act(() => redoBtn.focus())
    await user.keyboard('{Enter}')
    expect(view.state.doc.toString()).toBe('abcd')
    expect(redoBtn).toHaveFocus()
    expect(redoBtn).toBeEnabled()
    expect(redoBtn).toHaveAttribute('aria-disabled', 'true')
  })

  it('Smaller and Larger text keep keyboard focus at the smallest and largest size', async () => {
    const user = userEvent.setup()
    const { s, id } = setup('abc', false)
    act(() => s().setNoteFontSize(id, EDITOR_FONT_MIN + 1, false))
    const smaller = screen.getByRole('button', { name: 'Smaller text' })
    act(() => smaller.focus())
    await user.keyboard('{Enter}{Enter}')
    expect(s().notes[id].fontSize).toBe(EDITOR_FONT_MIN)
    expect(smaller).toHaveFocus()
    expect(smaller).toBeEnabled()
    expect(smaller).toHaveAttribute('aria-disabled', 'true')
    act(() => s().setNoteFontSize(id, EDITOR_FONT_MAX - 1, false))
    const larger = screen.getByRole('button', { name: 'Larger text' })
    act(() => larger.focus())
    await user.keyboard('{Enter}{Enter}')
    expect(s().notes[id].fontSize).toBe(EDITOR_FONT_MAX)
    expect(larger).toHaveFocus()
    expect(larger).toBeEnabled()
    expect(larger).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('Transform menu', () => {
  it('formats the note as JSON from the toolbar', async () => {
    const user = userEvent.setup()
    const { id, s } = setup('{"a":1}', false)
    await user.click(screen.getByRole('button', { name: 'Transform' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Format JSON' }))
    await vi.waitFor(() => expect(s().notes[id].content).toBe('{\n  "a": 1\n}'))
  })

  it('explains invalid input instead of changing the note', async () => {
    const user = userEvent.setup()
    const { id, s } = setup('not json', false)
    await user.click(screen.getByRole('button', { name: 'Transform' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Format JSON' }))
    await vi.waitFor(() =>
      expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/^Not valid JSON/),
    )
    expect(s().notes[id].content).toBe('not json')
  })

  it('is on the compact (phone) toolbar too', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    render(<Toolbar noteId={id} compact />)
    expect(screen.getAllByRole('button', { name: 'Transform' }).length).toBeGreaterThan(0)
  })

  it('every transform is also a palette command', () => {
    const ids = COMMANDS.filter((c) => c.id.startsWith('text.')).map((c) => c.title)
    expect(ids).toEqual(expect.arrayContaining(['Format JSON', 'URL decode', 'YAML → JSON']))
  })
})

describe('code tools', () => {
  it('code notes get Indent, Outdent and Comment buttons that work without a keyboard', async () => {
    const { id, s } = setup('let x = 1', false)
    act(() => s().setLanguage(id, 'javascript'))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Indent' }))
    expect(s().notes[id].content).toBe('  let x = 1')
    await user.click(screen.getByRole('button', { name: 'Outdent' }))
    expect(s().notes[id].content).toBe('let x = 1')
    // Comment syntax comes from the language, which loads lazily.
    await vi.waitFor(async () => {
      await user.click(screen.getByRole('button', { name: 'Comment line' }))
      expect(s().notes[id].content).toBe('// let x = 1')
    })
  })

  it('plain text notes don’t show them', () => {
    setup('x', false)
    expect(screen.queryByRole('button', { name: 'Indent' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Comment line' })).toBeNull()
  })

  it('INI / .env notes comment a line with #', async () => {
    const { id, s } = setup('API_KEY=abc', false)
    act(() => s().setLanguage(id, 'ini'))
    const user = userEvent.setup()
    await vi.waitFor(async () => {
      await user.click(screen.getByRole('button', { name: 'Comment line' }))
      expect(s().notes[id].content).toBe('# API_KEY=abc')
    })
  })

  it('JSON and Diff notes, which have no comments, get no Comment line button', () => {
    const { id, s } = setup('{}', false)
    for (const language of ['json', 'diff'] as const) {
      act(() => s().setLanguage(id, language))
      expect(screen.getByRole('button', { name: 'Indent' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Comment line' }), language).toBeNull()
    }
  })
})

describe('Outline', () => {
  const DOC = '# Title\n\nintro\n\n## Part one\n\ntext\n\n## Part two\n\nend'

  it('lists a Markdown note’s headings and jumps to one', async () => {
    const { id, s, view } = setup(DOC, true)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Outline' }))
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['Title', 'Part one', 'Part two'])
    await user.click(screen.getByRole('menuitem', { name: 'Part two' }))
    const at = DOC.indexOf('## Part two')
    expect(s().ui.reveal).toMatchObject({ noteId: id, from: at, to: at })
    await vi.waitFor(() => expect(view.state.selection.main.head).toBe(at))
    // The cursor is in the note at that heading, ready to type; the menu doesn't take it back.
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(view.contentDOM).toHaveFocus()
  })

  it('after a choice made with the keyboard, focus goes back to the menu button', async () => {
    setup('x', false)
    const user = userEvent.setup()
    const font = screen.getByRole('button', { name: 'Font' })
    act(() => font.focus())
    await user.keyboard('{Enter}')
    await screen.findByRole('menu')
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(document.activeElement).not.toBe(document.body)
    expect(font).toHaveFocus()
  })

  it('switches from preview-only to side by side, so the jump is visible', async () => {
    const { id, s } = setup(DOC, true)
    act(() => s().setViewState(id, { previewMode: 'preview' }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Outline' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Part one' }))
    expect(s().session.perTab[id]?.previewMode).toBe('split')
  })

  it('can keep the outline open beside the note', async () => {
    const { s } = setup(DOC, true)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Outline' }))
    await user.click(
      await screen.findByRole('menuitemcheckbox', { name: 'Keep open beside the note' }),
    )
    expect(s().settings.showOutline).toBe(true)
  })

  it('says when there are no headings yet', async () => {
    setup('no headings', true)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Outline' }))
    expect(await screen.findByText(/No headings yet/)).toBeInTheDocument()
  })

  it('isn’t offered for plain text notes', () => {
    const { id, s } = setup(DOC, false)
    act(() => s().setLanguage(id, 'plaintext'))
    expect(screen.queryByRole('button', { name: 'Outline' })).toBeNull()
  })
})

describe('toolbar menus on touch screens', () => {
  // The phone's tool row scrolls sideways, and a swipe often starts on one of these.
  const MENUS = [
    ['Heading', false],
    ['List', false],
    ['Change case', false],
    ['Line tools', false],
    ['Transform', false],
    ['Outline', true],
  ] as const
  const content = (markdown: boolean) => (markdown ? '# Title' : 'x')

  it.each(MENUS)(
    'a swipe that starts on %s just scrolls: no menu, and the cursor stays in the note',
    (name, markdown) => {
      const { view } = setup(content(markdown), markdown)
      act(() => view.focus())
      const button = screen.getByRole('button', { name })
      // The browser takes the touch for scrolling: pointercancel, and no click.
      fireEvent.pointerDown(button, { pointerType: 'touch' })
      fireEvent.pointerCancel(button, { pointerType: 'touch' })
      expect(screen.queryByRole('menu')).toBeNull()
      expect(view.contentDOM).toHaveFocus()
    },
  )

  it.each(MENUS)('a tap on %s opens its menu, and another tap closes it', (name, markdown) => {
    setup(content(markdown), markdown)
    const button = screen.getByRole('button', { name })
    // Android follows a tap with a click; it mustn't close the menu again.
    const tap = () => {
      fireEvent.pointerDown(button, { pointerType: 'touch', clientX: 20, clientY: 20 })
      fireEvent.pointerUp(button, { pointerType: 'touch', clientX: 22, clientY: 21 })
      fireEvent.click(button)
    }
    tap()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    tap()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('a tap opens a menu with no click after it, as on iOS', () => {
    setup('x', false)
    const button = screen.getByRole('button', { name: 'Change case' })
    fireEvent.pointerDown(button, { pointerType: 'touch' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.pointerUp(button, { pointerType: 'touch' })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('a finger that slides off before it lifts opens nothing', () => {
    setup('x', false)
    const button = screen.getByRole('button', { name: 'Change case' })
    fireEvent.pointerDown(button, { pointerType: 'touch', clientX: 20, clientY: 20 })
    fireEvent.pointerUp(button, { pointerType: 'touch', clientX: 80, clientY: 20 })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('a pen works like a finger: it opens on the tap, not at touch-down', () => {
    setup('x', false)
    const button = screen.getByRole('button', { name: 'Change case' })
    fireEvent.pointerDown(button, { pointerType: 'pen' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.pointerUp(button, { pointerType: 'pen' })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('a mouse still opens a menu as the button goes down', () => {
    setup('x', false)
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Change case' }), {
      pointerType: 'mouse',
    })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('Enter, Space and the down arrow still open a menu', async () => {
    setup('x', false)
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: 'Change case' })
    for (const key of ['{Enter}', ' ', '{ArrowDown}']) {
      act(() => button.focus())
      await user.keyboard(key)
      expect(await screen.findByRole('menu')).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).toBeNull()
    }
  })
})

describe('toolbar menus on phones', () => {
  it('their rows are 44px tall, and a long menu scrolls instead of running off the screen', async () => {
    setup('x', false)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Transform' }))
    const menu = await screen.findByRole('menu')
    // At any size: a phone held sideways has room for few rows too.
    expect(menu).toHaveClass(
      'max-h-[var(--radix-dropdown-menu-content-available-height)]',
      'overflow-y-auto',
    )
    for (const row of within(menu).getAllByRole('menuitem'))
      expect(row).toHaveClass('max-sm:min-h-11')
  })

  it('so are the Outline’s headings', async () => {
    setup('# Title\n\n## Part one', true)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Outline' }))
    const rows = await screen.findAllByRole('menuitem')
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toHaveClass('max-sm:min-h-11')
  })
})

describe('toolbar menus and Back on phones', () => {
  let media: ReturnType<typeof stubMedia>
  beforeEach(async () => {
    // The last test's unmount steps back over its history entries two of jsdom's tasks later:
    // let that land, then start on an entry of no sheet's, as a fresh page load does.
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    history.replaceState(null, '')
    phoneStore.setState({ stack: [] })
  })
  afterEach(() => media?.restore())
  /** Press Back and wait for the browser's popstate (jsdom fires it a moment later) to land. */
  const back = async () =>
    act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })

  it('Back closes an open menu (Heading), not the app', async () => {
    media = stubMedia({ phone: true, touch: true })
    initStore(createAppStore()).getState().newNote({ content: 'x' })
    // The app's own page, with another before it that Back must not reach.
    history.pushState({ page: 'notes' }, '')
    render(<App />)
    const start = history.length
    const button = screen.getByRole('button', { name: 'Heading' })
    fireEvent.pointerDown(button, { pointerType: 'touch' })
    fireEvent.pointerUp(button, { pointerType: 'touch' })
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(phoneStore.getState().stack).toHaveLength(1)
    expect(history.length).toBe(start + 1)
    await back()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(phoneStore.getState().stack).toEqual([])
    expect(history.state).toEqual({ page: 'notes' })
  })
})

// Zen hides the toolbar, the Zen button with it: the cursor goes back into the note, as it does
// from the menu and the shortcut, rather than to the page.
it('the toolbar’s Zen button leaves focus in the note', async () => {
  initStore(createAppStore()).getState().newNote({ content: 'x' })
  render(<App />)
  const zen = await screen.findByRole('button', { name: 'Zen mode' })
  zen.focus()
  await userEvent.setup().keyboard('{Enter}')
  await waitFor(() => expect(document.activeElement).toHaveClass('cm-content'))
})

// Wrap long lines and Voice typing show "on" with an edge (3:1), not by the accent's faint tint
// and colour alone, as the find options do.
it('a toolbar toggle that’s on shows an edge, not only a tint', () => {
  setup('x', false)
  expect(screen.getByRole('button', { name: 'Wrap long lines' })).toHaveClass(
    'aria-pressed:ring-1',
    'aria-pressed:ring-accent',
  )
})

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Note } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { Editor } from '../editor/Editor'
import { setSpellServiceForTests, teachWords, type SpellService } from './spellService'

const KNOWN = ['i', 'saw', 'the', 'cat', 'sat', 'on', 'mat', 'hello']
let added: string[]
/** A stand-in dictionary: it knows KNOWN, and the words added to it. */
function fakeService(): SpellService {
  added = []
  const known = new Set(KNOWN)
  return {
    check: async (words) => new Set(words.filter((w) => !known.has(w.toLowerCase()))),
    suggest: async (word) => (word === 'teh' ? ['the', 'ten'] : []),
    add: (word) => {
      added.push(word)
      known.add(word.toLowerCase())
    },
  }
}

beforeEach(() => setSpellServiceForTests(fakeService()))
afterEach(() => setSpellServiceForTests(null))

function setup(content: string, spellcheck = true, note: Partial<Note> = {}) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  s().updateSettings({ spellcheck })
  const id = s().newNote({ content, ...note })
  const { container } = render(<Editor noteId={id} />)
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
  return { s, id, view, container }
}

const shiftF10 = (view: EditorView) =>
  act(
    () =>
      void runScopeHandlers(
        view,
        new KeyboardEvent('keydown', { key: 'F10', shiftKey: true }),
        'editor',
      ),
  )

const marked = (container: HTMLElement) =>
  [...container.querySelectorAll('.np-misspelled')].map((e) => e.textContent)

/** A click inside the word, the way the editor sees a pointer selection. */
const clickInside = (view: EditorView, pos: number) =>
  act(() => view.dispatch({ selection: { anchor: pos }, userEvent: 'select.pointer' }))

describe('spell check', () => {
  it('underlines misspelled words, not code or the browser’s own guesses', async () => {
    const { container } = setup('I saw teh cat. `npm instal` sat on the mat.')
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
    expect(container.querySelector('.cm-content')).toHaveAttribute('spellcheck', 'false')
  })

  it('says a word is misspelled to someone reading word by word, not only with a red line', async () => {
    const { container } = setup('I saw teh cat')
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
    expect(container.querySelector('.np-misspelled')).toHaveAttribute('aria-invalid', 'spelling')
  })

  it('does nothing while it’s off', async () => {
    const { container } = setup('I saw teh cat', false)
    await new Promise((r) => setTimeout(r, 400))
    expect(marked(container)).toEqual([])
  })

  it('leaves the word being typed alone until the cursor moves on', async () => {
    const { view, container } = setup('I saw teh cat', true)
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
    const type = (from: number, insert: string) =>
      view.dispatch({
        changes: { from, insert },
        selection: { anchor: from + insert.length },
        userEvent: 'input.type',
      })
    act(() => {
      view.focus()
      type(13, ' helo')
    })
    await new Promise((r) => setTimeout(r, 400))
    expect(marked(container)).toEqual(['teh'])
    act(() => type(18, ' '))
    await waitFor(() => expect(marked(container)).toEqual(['teh', 'helo']))
  })

  it('keeps the mark on a word the cursor rests in, and Shift+F10 opens its fixes', async () => {
    const { view, container } = setup('I saw teh cat')
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
    act(() => {
      view.focus()
      view.dispatch({ selection: { anchor: 7 } })
    })
    // Long enough for the next check: a word you're only in isn't one being typed.
    await new Promise((r) => setTimeout(r, 400))
    expect(marked(container)).toEqual(['teh'])
    shiftF10(view)
    expect(await screen.findByRole('button', { name: 'the' })).toBeInTheDocument()
  })

  it('leaves code notes alone: their words are spelled that way on purpose', async () => {
    const service = fakeService()
    const check = vi.spyOn(service, 'check')
    setSpellServiceForTests(service)
    const code = 'import os\n\ndef main(*args, **kwargs):\n    return len(str(args))\n'
    const { container } = setup(code, true, { language: 'python' })
    await new Promise((r) => setTimeout(r, 400))
    expect(marked(container)).toEqual([])
    expect(check).not.toHaveBeenCalled()
  })

  it('offers fixes for a misspelled word and applies one', async () => {
    const { s, id, view, container } = setup('I saw teh cat')
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
    clickInside(view, 7)
    await userEvent.click(await screen.findByRole('button', { name: 'the' }))
    expect(s().notes[id].content).toBe('I saw the cat')
    await waitFor(() => expect(marked(container)).toEqual([]))
  })

  it('adds a word to the personal dictionary', async () => {
    const { view, container } = setup('I saw Zorbex')
    await waitFor(() => expect(marked(container)).toEqual(['Zorbex']))
    clickInside(view, 8)
    await userEvent.click(await screen.findByRole('button', { name: 'Add to dictionary' }))
    expect(added).toEqual(['Zorbex'])
    await waitFor(() => expect(marked(container)).toEqual([]))
  })

  it('clears an added word in every open note at once', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    s().updateSettings({ spellcheck: true })
    const a = s().newNote({ content: 'I saw Zorbex' })
    const b = s().newNote({ content: 'Zorbex sat on the mat' })
    const first = render(<Editor noteId={a} />).container
    const second = render(<Editor noteId={b} side />).container
    await waitFor(() => expect(marked(first)).toEqual(['Zorbex']))
    await waitFor(() => expect(marked(second)).toEqual(['Zorbex']))
    clickInside(EditorView.findFromDOM(first.querySelector('.cm-editor') as HTMLElement)!, 8)
    await userEvent.click(await screen.findByRole('button', { name: 'Add to dictionary' }))
    await waitFor(() => expect(marked(second)).toEqual([]))
    expect(marked(first)).toEqual([])
  })

  it('clears the words a restored backup adds, in the notes already open', async () => {
    const service = fakeService()
    setSpellServiceForTests(service)
    const { container } = setup('I saw Zorbex')
    await waitFor(() => expect(marked(container)).toEqual(['Zorbex']))
    // teachWords gives the backup's words to each running dictionary: here, the stand-in.
    service.add('Zorbex')
    act(() => teachWords(['Zorbex']))
    await waitFor(() => expect(marked(container)).toEqual([]))
  })

  it('starts by itself when the connection comes back', async () => {
    // Turned on offline: the dictionary can't download until the device is back online.
    let online = false
    const service = fakeService()
    const check = service.check
    service.check = (words) => (online ? check(words) : Promise.reject(new Error('offline')))
    setSpellServiceForTests(service)
    const { container } = setup('I saw teh cat')
    await new Promise((r) => setTimeout(r, 400))
    expect(marked(container)).toEqual([])
    online = true
    act(() => void window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
  })

  it('checks in the background, not on every keystroke', async () => {
    const service = fakeService()
    const check = vi.spyOn(service, 'check')
    setSpellServiceForTests(service)
    const { view } = setup('I saw the cat')
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1))
    act(() => {
      for (const ch of ' and more words here') view.dispatch(view.state.replaceSelection(ch))
    })
    await new Promise((r) => setTimeout(r, 500))
    expect(check.mock.calls.length).toBeLessThanOrEqual(3)
  })
})

describe('spell check language', () => {
  it('checks with the chosen language’s dictionary, switching when the setting changes', async () => {
    const byLang = (known: string[]): SpellService => ({
      check: async (words) => new Set(words.filter((w) => !known.includes(w.toLowerCase()))),
      suggest: async () => [],
      add: () => {},
    })
    setSpellServiceForTests((lang) =>
      lang === 'es' ? byLang(['la', 'casa']) : byLang(['the', 'house']),
    )
    const store = initStore(createAppStore())
    const s = () => store.getState()
    s().updateSettings({ spellLanguage: 'en-US', spellcheck: true })
    const id = s().newNote({ content: '- the house la casa' })
    const { container } = render(<Editor noteId={id} />)
    await waitFor(() => expect(marked(container)).toEqual(['la', 'casa']))
    act(() => s().updateSettings({ spellLanguage: 'es' }))
    await waitFor(() => expect(marked(container)).toEqual(['the', 'house']))
  })

  it('opens the fixes from the keyboard, with focus on the first one; Escape goes back', async () => {
    const { s, id, view, container } = setup('I saw teh cat')
    await waitFor(() => expect(marked(container)).toEqual(['teh']))
    act(() => {
      view.focus()
      view.dispatch({ selection: { anchor: 7 } })
    })
    const key = (init: KeyboardEventInit) =>
      act(() => void runScopeHandlers(view, new KeyboardEvent('keydown', init), 'editor'))
    key({ key: 'F10', shiftKey: true })
    const first = await screen.findByRole('button', { name: 'the' })
    await waitFor(() => expect(first).toHaveFocus())
    const user = userEvent.setup()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'ten' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: /spelling/i })).toBeNull()
    expect(view.contentDOM).toHaveFocus()
    // The context menu key opens it too, and Enter applies the fix.
    key({ key: 'ContextMenu' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'the' })).toHaveFocus())
    await user.keyboard('{Enter}')
    expect(s().notes[id].content).toBe('I saw the cat')
    expect(view.contentDOM).toHaveFocus()
  })
})

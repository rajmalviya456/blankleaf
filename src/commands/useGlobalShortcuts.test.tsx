import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { whenParsed } from '../../tests/editor'
import { App } from '../app/App'
import type { LanguageId } from '../domain/types'
import { createAppStore, initStore } from '../store/store'

function setup(content: string, language: LanguageId) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote()
  store.getState().updateContent(id, content)
  store.getState().setLanguage(id, language)
  render(<App />)
  return { id, s: () => store.getState() }
}

/** Ctrl+/ (jsdom isn't a Mac) pressed in the note's text, once its language has loaded. */
async function slashInEditor() {
  const editor = await screen.findByRole('textbox', { name: 'Note text' })
  await whenParsed(EditorView.findFromDOM(editor.closest('.cm-editor') as HTMLElement)!)
  act(() => void fireEvent.keyDown(editor, { code: 'Slash', key: '/', ctrlKey: true }))
}

describe('Ctrl+/ in a code note', () => {
  it.each(['ini', 'nginx'] as const)('comments the line out with # in %s', async (language) => {
    const { s, id } = setup('API_KEY=abc', language)
    await slashInEditor()
    expect(s().notes[id].content).toBe('# API_KEY=abc')
    expect(screen.queryByRole('dialog', { name: /shortcuts/i })).toBeNull()
  })

  it.each(['json', 'diff'] as const)(
    'opens the shortcuts in %s, which has no comments',
    async (language) => {
      const { s, id } = setup('{"a": 1}', language)
      await slashInEditor()
      expect(await screen.findByRole('dialog', { name: /shortcuts/i })).toBeInTheDocument()
      expect(s().notes[id].content).toBe('{"a": 1}')
    },
  )
})

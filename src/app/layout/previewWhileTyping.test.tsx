import { act, render, screen, waitFor, within } from '@testing-library/react'
import Markdown from 'react-markdown'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { App } from '../App'

// The preview's Markdown pass, watched: drawing a long note is what would hold typing up.
vi.mock('react-markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-markdown')>()
  return { ...actual, default: vi.fn(actual.default) }
})

// The preview's code, loaded before the tests: what they wait for is the drawing, not the download.
beforeAll(async () => {
  await import('../../features/editor/MarkdownPreview')
})

/** A Markdown note of about `size` characters, too short to be drawn in chunks. */
function note(size: number) {
  let text = '# Notes\n\n'
  for (let i = 0; text.length < size; i++)
    text += `## Part ${i}\n\nSome *words* here, and a [link](https://example.com/${i}).\n\n- [ ] task ${i}\n\n`
  return text
}

function split(content: string) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content, mode: 'markdown', language: 'markdown' })
  s().setViewState(id, { previewMode: 'split' })
  render(<App />)
  return { s, id }
}

describe('the preview beside a note being typed', () => {
  it('in a long note, is drawn again once typing pauses, not at every keystroke', async () => {
    let text = note(19_000)
    const { s, id } = split(text)
    const pane = await screen.findByRole('region', { name: /^Preview:/ })
    await within(pane).findByText('task 3')
    vi.mocked(Markdown).mockClear()
    for (const key of ' typed') {
      text += key
      act(() => s().updateContent(id, text))
    }
    expect(Markdown).not.toHaveBeenCalled()
    expect(within(pane).queryByText(/typed$/)).toBeNull()
    await waitFor(() => expect(within(pane).getByText(/typed$/)).toBeInTheDocument())
  })

  it('in a short note, keeps up with every keystroke', async () => {
    let text = note(2_000)
    const { s, id } = split(text)
    const pane = await screen.findByRole('region', { name: /^Preview:/ })
    await within(pane).findByText('task 3')
    text += ' typed'
    act(() => s().updateContent(id, text))
    expect(within(pane).getByText(/typed$/)).toBeInTheDocument()
  })
})

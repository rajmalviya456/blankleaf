import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { App } from '../App'

const engine = vi.hoisted(() => ({ renderDiagram: vi.fn() }))
vi.mock('../../features/editor/diagramEngine', () => engine)

beforeEach(() =>
  engine.renderDiagram.mockResolvedValue(
    '<svg><style>.flowchart-link { stroke: #333 }</style><text>A</text></svg>',
  ),
)
afterEach(() => window.getSelection()?.removeAllRanges())

/** A Markdown note shown as Preview, opened at the first `word` after `before` in its text. */
async function openAt(content: string, word: string, before = '') {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content, mode: 'markdown', language: 'markdown' })
  s().setViewState(id, { previewMode: 'preview' })
  render(<App />)
  return async (drawn: () => Promise<unknown>) => {
    await drawn()
    const at = content.indexOf(word, content.indexOf(before))
    act(() => s().reveal(id, at, at + word.length))
    await waitFor(() => expect(window.getSelection()?.toString()).toBe(word))
    return window.getSelection()!.anchorNode!.parentElement!
  }
}

describe('a search result in a note shown as Preview', () => {
  it('selects the word in the text, not in a diagram’s styles', async () => {
    const reveal = await openAt(
      '```mermaid\ngraph TD; A-->B\n```\n\nThe login link expires.',
      'link',
    )
    const at = await reveal(() => screen.findByRole('img', { name: 'Diagram' }))
    expect(at.tagName).toBe('P')
    expect(at).toHaveTextContent('The login link expires.')
  })

  it('selects the word in the text, not in a formula’s hidden source', async () => {
    const content = 'Say $$\\text{link}$$ here.\n\nThe login link expires.'
    const reveal = await openAt(content, 'link', 'The login')
    const at = await reveal(() =>
      waitFor(() => expect(document.querySelector('.katex')).not.toBeNull()),
    )
    expect(at.tagName).toBe('P')
    expect(at).toHaveTextContent('The login link expires.')
  })
})

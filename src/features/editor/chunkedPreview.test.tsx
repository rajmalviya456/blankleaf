import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { ChunkedPreview } from './MarkdownPreview'

function bigNote() {
  let text = '# Big\n\n'
  for (let i = 0; text.length < 40_000; i++)
    text += `## Part ${i}\n\nSome words here.\n\n- [ ] task ${i}\n\n`
  return text
}

describe('preview of a big note', () => {
  it('is drawn in chunks inside one preview', async () => {
    const store = initStore(createAppStore())
    const id = store
      .getState()
      .newNote({ content: bigNote(), mode: 'markdown', language: 'markdown' })
    store.getState().setViewState(id, { previewMode: 'preview' })
    render(<App />)
    const article = await screen.findByRole('article', { name: 'Markdown preview' })
    await waitFor(() => expect(article.querySelectorAll('.md-preview').length).toBeGreaterThan(3))
    expect(screen.getAllByRole('article', { name: 'Markdown preview' })).toHaveLength(1)
  })

  it('ticks the right checklist item in a later chunk', async () => {
    const store = initStore(createAppStore())
    const content = bigNote()
    const id = store.getState().newNote({ content, mode: 'markdown', language: 'markdown' })
    store.getState().setViewState(id, { previewMode: 'preview' })
    render(<App />)
    const article = await screen.findByRole('article', { name: 'Markdown preview' })
    const box = await within(article).findByRole('checkbox', { name: 'task 150' })
    await userEvent.click(box)
    const after = store.getState().notes[id].content
    expect(after).toContain('- [x] task 150\n')
    expect(after.replace('- [x] task 150\n', '- [ ] task 150\n')).toBe(content)
  })

  it('keeps its place when the note grows big enough to be drawn in chunks', async () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    let text = '# Big\n\n'
    for (let i = 0; text.length < 19_800; i++) text += `Paragraph ${i} has some words.\n\n`
    const id = s().newNote({ content: text, mode: 'markdown', language: 'markdown' })
    s().setViewState(id, { previewMode: 'split' })
    render(<App />)
    const pane = await screen.findByRole('region', { name: /^Preview:/ })
    await within(pane).findByText('Paragraph 10 has some words.')
    pane.scrollTop = 5000
    // As in a browser: once the page is shorter than where it was scrolled to, the scroll follows.
    const layout = new MutationObserver(() => {
      pane.scrollTop = Math.min(pane.scrollTop, pane.textContent!.length)
    })
    layout.observe(pane, { childList: true, subtree: true, characterData: true })
    act(() => s().updateContent(id, text + 'More words.\n\n'.repeat(40)))
    await waitFor(() =>
      expect(pane.querySelectorAll('.md-preview-chunked > .md-preview').length).toBeGreaterThan(1),
    )
    layout.disconnect()
    expect(pane.scrollTop).toBe(5000)
  })

  it('is drawn whole when it uses footnotes', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({
      content: bigNote() + 'See[^1].\n\n[^1]: note',
      mode: 'markdown',
      language: 'markdown',
    })
    store.getState().setViewState(id, { previewMode: 'preview' })
    render(<App />)
    const article = await screen.findByRole('article', { name: 'Markdown preview' })
    act(() => {})
    expect(article.querySelectorAll('.md-preview .md-preview').length).toBe(0)
    expect(article).toHaveClass('md-preview')
  })

  const filler = (n: number) => {
    let text = ''
    for (let i = 0; text.length < n; i++) text += `Paragraph ${i} has some words.\n\n`
    return text
  }

  it('hides a comment’s text, as a small note’s preview does', () => {
    const { container } = render(
      <ChunkedPreview source={`<!--\n\n${filler(9000)}Secret\n\n-->\n\nAfter`} inPlace />,
    )
    expect(container.textContent).not.toContain('Secret')
    expect(container.textContent).toContain('After')
  })

  it('gives repeated headings ids unique across the whole note, as GitHub does', () => {
    const source = `## Notes\n\n${filler(9000)}## Notes\n\n${filler(9000)}## Notes\n\nEnd`
    const { container } = render(<ChunkedPreview source={source} inPlace />)
    expect(container.querySelectorAll('.md-preview').length).toBeGreaterThan(2)
    expect([...container.querySelectorAll('h2')].map((h) => h.id)).toEqual([
      'user-content-notes',
      'user-content-notes-1',
      'user-content-notes-2',
    ])
  })
})

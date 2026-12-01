/** Right-to-left writing (Arabic, Hebrew, Persian, Urdu): each line and block reads its own way. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../domain/defaults'
import { MarkdownPreview } from './MarkdownPreview'
import { lineDirection } from './textDirection'
import { useEditorExtensions } from './useEditorExtensions'

let view: EditorView | undefined
afterEach(() => {
  view?.destroy()
  view = undefined
})

describe('the editor', () => {
  it('lets each line run in its own direction: Hebrew from the right, English from the left', () => {
    view = new EditorView({
      state: EditorState.create({ doc: 'שלום עולם!\nhello', extensions: [lineDirection] }),
      parent: document.body,
    })
    expect(view.state.facet(EditorView.perLineTextDirection)).toBe(true)
    const lines = [...view.contentDOM.querySelectorAll('.cm-line')]
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line).toHaveAttribute('dir', 'auto')
  })

  it('is part of every note editor', () => {
    const { result } = renderHook(() =>
      useEditorExtensions({ wrap: true, settings: DEFAULT_SETTINGS }),
    )
    const state = EditorState.create({ extensions: result.current })
    expect(state.facet(EditorView.perLineTextDirection)).toBe(true)
  })
})

describe('the Markdown preview', () => {
  it('sets each block’s direction from its own text, and leaves code left to right', () => {
    const { container } = render(
      <MarkdownPreview
        source={
          '# כותרת\n\nפסקה ראשונה.\n\n- פריט\n- item\n\n> ציטוט\n\n| א | ב |\n|---|---|\n| 1 | 2 |\n\n```\ncode()\n```'
        }
      />,
    )
    for (const sel of ['h1', 'p', 'ul', 'li', 'blockquote', 'th', 'td'])
      for (const el of container.querySelectorAll(sel))
        expect(el, sel).toHaveAttribute('dir', 'auto')
    expect(container.querySelector('pre')).toHaveAttribute('dir', 'ltr')
  })
})

describe('the preview’s styles', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
    .split('/*')
    .map((part, i) => (i ? part.slice(part.indexOf('*/') + 2) : part))
    .join('')
  /** Everything a top-level rule for exactly `selector` declares. */
  const rule = (selector: string) =>
    [...css.matchAll(/(^|\n)([^{}@]+)\{([^{}]*)\}/g)]
      .filter((m) => m[2].split(',').some((s) => s.trim() === selector))
      .map((m) => m[3])
      .join('\n')

  it('indent lists, checklists and quotes on the side the text starts from', () => {
    expect(rule('.md-preview ul')).toMatch(/padding-inline-start:\s*1\.5em/)
    expect(rule('.md-preview ul')).not.toMatch(/padding-left/)
    expect(rule('.md-preview blockquote')).toMatch(/border-inline-start:\s*3px solid/)
    expect(rule('.md-preview blockquote')).toMatch(/padding-inline-start:\s*1em/)
    expect(rule('.md-preview blockquote')).not.toMatch(/(border|padding)-left/)
    expect(rule('.md-preview .task-list-item')).toMatch(/margin-inline-start:\s*-1\.3em/)
    expect(rule(".md-preview .task-list-item input[type='checkbox']")).toMatch(
      /margin-inline-end:\s*0\.45em/,
    )
  })
})

import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CodeMirror from '@uiw/react-codemirror'
import { whenParsed } from '../../../tests/editor'
import { loadLanguage } from '../editor/languages'

/**
 * A shared Markdown note's "Show source", set up as the share page sets it up: read-only, with
 * the Markdown language and the keys that come with it. The text must stay as the sender wrote
 * it, and Tab must move on from it.
 */
async function showSource(text: string) {
  const markdown = await loadLanguage('markdown')
  const { container } = render(
    <>
      <button type="button">Preview</button>
      <CodeMirror
        value={text}
        editable={false}
        readOnly
        basicSetup={false}
        extensions={[
          lineNumbers(),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({
            'aria-label': 'Shared note',
            'aria-readonly': 'true',
            tabindex: '0',
          }),
          EditorView.lineWrapping,
          markdown!,
        ]}
      />
      <button type="button">Next</button>
    </>,
  )
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)!
  await whenParsed(view, 'markdown')
  const at = (pos: number) => {
    view.contentDOM.focus()
    view.dispatch({ selection: { anchor: pos } })
  }
  return { view, at, doc: () => view.state.doc.toString(), user: userEvent.setup() }
}

describe('a shared note’s source, read-only', () => {
  it('Tab and Shift+Tab move on from a table, leaving it as it was', async () => {
    const table = '|a|b|\n|-|-|\n|1|2|'
    const { view, at, doc, user } = await showSource(table)
    at(0)
    await user.keyboard('{Tab}')
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
    expect(doc()).toBe(table)

    at(1)
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(screen.getByRole('button', { name: 'Preview' })).toHaveFocus()
    expect(doc()).toBe(table)

    // In the last cell, Tab doesn't add a row either.
    at(table.length - 1)
    await user.keyboard('{Tab}')
    expect(view.contentDOM).not.toHaveFocus()
    expect(doc()).toBe(table)
  })

  it('formatting keys, Enter, Backspace and Tab on a list change nothing', async () => {
    const text = '# Plan\n\n- [ ] milk\n- eggs\n  - free range'
    const { at, doc, user } = await showSource(text)
    at(text.indexOf('milk') + 2)
    await user.keyboard('{Control>}b{/Control}')
    await user.keyboard('{Control>}{Alt>}1{/Alt}{/Control}')
    await user.keyboard('{Control>}{Shift>}8{/Shift}{/Control}')
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(doc()).toBe(text)
    // Enter would carry the list on; Backspace after a list mark would take it off.
    at(text.length)
    await user.keyboard('{Enter}')
    at(text.indexOf('eggs'))
    await user.keyboard('{Backspace}')
    // Tab on a list item would nest it under the one above, Shift+Tab take it out again.
    at(text.indexOf('eggs'))
    await user.keyboard('{Tab}')
    at(text.indexOf('free'))
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(doc()).toBe(text)
  })

  it('pasting a web address over selected words changes nothing', async () => {
    // What Ctrl+V or ⌘V sends (jsdom has no clipboard of its own).
    const pasteLink = (v: EditorView) => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: { getData: () => 'https://example.com' },
      })
      v.contentDOM.dispatchEvent(paste)
    }
    const text = 'say hello now'
    const { view, at, doc } = await showSource(text)
    at(4)
    view.dispatch({ selection: { anchor: 4, head: 9 } })
    pasteLink(view)
    expect(doc()).toBe(text)

    // A note being written still makes the words a link.
    const note = new EditorView({
      state: EditorState.create({
        doc: text,
        selection: { anchor: 4, head: 9 },
        extensions: [(await loadLanguage('markdown'))!],
      }),
      parent: document.body,
    })
    pasteLink(note)
    expect(note.state.doc.toString()).toBe('say [hello](https://example.com) now')
    note.destroy()
  })
})

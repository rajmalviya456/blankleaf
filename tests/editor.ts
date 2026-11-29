import { language, syntaxTreeAvailable } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { waitFor } from '@testing-library/react'
import { expect } from 'vitest'

/**
 * Until the note's language has loaded (it loads lazily) and parsed the whole text. On a busy
 * machine the first parse runs out of time and finishes in the background, and until it does
 * there are no folds, no list markup to continue and no matched brackets.
 */
export async function whenParsed(view: EditorView, name?: string) {
  await waitFor(() => {
    const lang = view.state.facet(language)
    if (name) expect(lang?.name).toBe(name)
    else expect(lang).not.toBeNull()
    expect(syntaxTreeAvailable(view.state, view.state.doc.length)).toBe(true)
  })
}

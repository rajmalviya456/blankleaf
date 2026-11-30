/**
 * The browser's own Print in the first moments after start, before the print view's code has
 * arrived (a file of its own, so that code isn't here yet).
 */
import { act, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'

afterEach(() => act(() => void window.dispatchEvent(new Event('afterprint'))))

it('prints a Markdown note’s whole text, as written, before the print view’s code is here', () => {
  const text = ['# Trip', '', ...Array.from({ length: 200 }, (_, i) => `- stop ${i + 1}`)].join(
    '\n',
  )
  const store = initStore(createAppStore())
  store.getState().newNote({ title: null, content: text, mode: 'markdown' })
  render(<App />)
  act(() => void window.dispatchEvent(new Event('beforeprint')))
  const root = document.getElementById('print-root')
  expect(root?.querySelector('pre')?.textContent).toBe(text)
  // Named after its first line already, so no title above it.
  expect(root?.querySelector('h1')).toBeNull()
})

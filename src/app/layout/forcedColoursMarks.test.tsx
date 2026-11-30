import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { SampleHint } from '../../features/sample/SampleHint'
import { NotesList } from '../../features/sidebar/NotesList'
import { App } from '../App'
import { Rail } from './Rail'

describe('marks that last in forced colours (Windows high contrast)', () => {
  it('the Trash dot and the open-in-a-tab dot keep their colour', () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    s().newNote({ content: 'open one' })
    s().trashNote(s().newNote({ content: 'thrown away' }))
    render(
      <>
        <Rail />
        <NotesList />
      </>,
    )
    for (const dot of [
      screen.getByTitle('Open in a tab'),
      document.querySelector('[aria-label="Trash"] span.rounded-full')!,
    ])
      expect(dot).toHaveClass('forced-color-adjust-none', 'forced-colors:bg-current')
  })

  it('the chosen rail button shows an edge, not only a tint', () => {
    const store = initStore(createAppStore())
    act(() => store.getState().setSidebar({ open: true, panel: 'notes' }))
    render(<Rail />)
    expect(screen.getByRole('button', { name: 'Notes', pressed: true })).toHaveClass(
      'ring-1',
      'ring-accent',
    )
  })
})

describe('the sample offer', () => {
  it('sits at the bottom left on laptops, clear of the toasts', () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    const { container } = render(<SampleHint noteId={id} />)
    expect(container.firstElementChild).toHaveClass('bottom-3', 'left-3')
  })
})

describe('Close outline', () => {
  it('from the keyboard, puts the cursor back in the note', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: '# One\n\ntext', mode: 'markdown' })
    store.getState().updateSettings({ showOutline: true })
    render(<App />)
    const close = await screen.findByRole('button', { name: 'Close outline' })
    close.focus()
    await userEvent.keyboard('{Enter}')
    expect(document.activeElement?.closest('.cm-editor')).not.toBeNull()
  })
})

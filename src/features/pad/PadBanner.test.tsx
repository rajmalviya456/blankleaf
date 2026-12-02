import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from '../../app/App'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { PadBanner } from './PadBanner'

afterEach(() => toastStore.getState().clear())

const ENDED = new Date(2026, 11, 2, 15, 30).getTime()
const day = new Date(ENDED).toLocaleDateString(undefined, { dateStyle: 'medium' })

function note(pad?: NotePad) {
  const store = initStore(createAppStore())
  const id = store
    .getState()
    .newNote({ content: 'q1\nq2', title: 'Interview', ...(pad && { pad }) })
  return { store, id, s: () => store.getState() }
}

describe('PadBanner', () => {
  it('tells a guest the owner ended sharing, and that this is their read-only copy', () => {
    const { id } = note({ id: 'p1', role: 'guest', state: 'closed', endedAt: ENDED })
    render(<PadBanner noteId={id} />)
    const banner = screen.getByRole('region', { name: 'Pad copy' })
    expect(banner).toHaveTextContent(
      `Sharing ended by the owner on ${day}. This is your copy. This pad copy is read-only.`,
    )
  })

  it('tells a guest the pad expired, rather than that the owner ended it', () => {
    const { id } = note({ id: 'p1', role: 'guest', state: 'closed', endedAt: ENDED, expired: true })
    render(<PadBanner noteId={id} />)
    expect(screen.getByRole('region', { name: 'Pad copy' })).toHaveTextContent(
      `This pad expired on ${day}. This is your copy. This pad copy is read-only.`,
    )
  })

  it('tells a guest who left when they did', () => {
    const { id } = note({ id: 'p1', role: 'guest', state: 'left', endedAt: ENDED })
    render(<PadBanner noteId={id} />)
    expect(screen.getByRole('region', { name: 'Pad copy' })).toHaveTextContent(
      `You left this pad on ${day}. This is your copy.`,
    )
  })

  it('isn’t shown on live pads, the owner’s ended pad, or ordinary notes', () => {
    for (const pad of [
      { id: 'p1', role: 'guest', state: 'live' },
      { id: 'p1', role: 'owner', state: 'live' },
      { id: 'p1', role: 'owner', state: 'closed', endedAt: ENDED },
      undefined,
    ] as const) {
      const { id } = note(pad)
      const { unmount } = render(<PadBanner noteId={id} />)
      expect(screen.queryByRole('region', { name: 'Pad copy' })).toBeNull()
      unmount()
    }
  })

  it('the ended banner duplicates the pad into an ordinary editable note', async () => {
    const { s, id } = note({ id: 'p1', role: 'guest', state: 'closed', endedAt: ENDED })
    render(<App />)
    const main = screen.getByRole('main')
    const banner = await within(main).findByRole('region', { name: 'Pad copy' })
    await userEvent
      .setup()
      .click(within(banner).getByRole('button', { name: 'Duplicate as my note' }))
    const copyId = s().session.activeTabId!
    expect(copyId).not.toBe(id)
    const copy = s().notes[copyId]
    expect(copy.pad).toBeUndefined()
    expect(copy.content).toBe('q1\nq2')
    expect(copy.title).toBe('Interview (copy)')
    // The copy is the person's own: no banner, and its editor takes typing.
    expect(within(screen.getByRole('main')).queryByRole('region', { name: 'Pad copy' })).toBeNull()
    const editor = await within(screen.getByRole('main')).findByRole('textbox')
    expect(editor).not.toHaveAttribute('aria-readonly', 'true')
    act(() => s().updateContent(copyId, 'mine'))
    expect(s().notes[copyId].content).toBe('mine')
    // The pad copy is still there, unchanged.
    expect(s().notes[id].pad).toEqual({ id: 'p1', role: 'guest', state: 'closed', endedAt: ENDED })
  })

  it('banner action is at least 44px tall', () => {
    const { id } = note({ id: 'p1', role: 'guest', state: 'closed', endedAt: ENDED })
    render(<PadBanner noteId={id} />)
    expect(screen.getByRole('button', { name: 'Duplicate as my note' })).toHaveClass('min-h-11')
  })
})

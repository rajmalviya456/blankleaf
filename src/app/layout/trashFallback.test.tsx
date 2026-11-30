import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'

afterEach(() => vi.restoreAllMocks())

describe('Show Trash when Trash’s code can’t download', () => {
  it('goes back to the notes, and Trash doesn’t take the focus later', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('../../features/sidebar/TrashPanel', () => {
      throw new TypeError('Failed to fetch dynamically imported module: https://x.dev/a/T-1.js')
    })
    onTestFinished(() => void vi.doUnmock('../../features/sidebar/TrashPanel'))
    const { SidePanel } = await import('./SidePanel')
    const store = await import('../../store/store')
    const s = () => store.getStore().getState()
    store.initStore(store.createAppStore())
    render(<SidePanel />)
    act(() => {
      s().setUi({ focusTrash: true })
      s().setSidebar({ open: true, panel: 'trash' })
    })
    await waitFor(() => expect(s().session.sidebar.panel).toBe('notes'))
    expect(screen.getByRole('list', { name: 'Notes' })).toBeInTheDocument()
    expect(s().ui.focusTrash).toBe(false)
  })
})

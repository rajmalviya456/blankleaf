import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShareRow } from '../../db/db'
import type { ShareHost } from './host'

afterEach(() => {
  vi.doUnmock('./SharesPopover')
  vi.resetModules()
  vi.restoreAllMocks()
})

describe('the list of active shares’ code', () => {
  it('says so when it can’t download, and closes; the next try opens it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    let fails = 1
    vi.doMock('./SharesPopover', async (original) => {
      if (fails-- > 0) throw new TypeError('Failed to fetch dynamically imported module')
      return original()
    })
    const { SharesIndicator } = await import('./SharesIndicator')
    const { setShareHost } = await import('./shareStore')
    const { toastStore } = await import('../../ui/toast')
    const rows = [
      {
        id: 's1',
        title: 'plans',
        createdAt: Date.now(),
        expiresAt: Date.now() + 247_000,
        opens: 0,
      },
    ] as ShareRow[]
    const none: string[] = []
    setShareHost({
      active: () => rows,
      reconnecting: () => none,
      subscribe: () => () => {},
    } as unknown as ShareHost)
    render(<SharesIndicator />)
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: /^Sharing 1 note/ })
    await user.click(button)
    await waitFor(() =>
      expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
        'Couldn’t open Active shares — check your connection, then try again.',
      ]),
    )
    expect(button).toHaveAttribute('aria-expanded', 'false')

    vi.doMock('./SharesPopover', (original) => original())
    await user.click(button)
    expect(await screen.findByRole('dialog', { name: 'Active shares' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy message for plans' })).toHaveFocus()
  })
})

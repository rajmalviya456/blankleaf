import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShareRow } from '../../db/db'
import { ActiveSharesList } from './ActiveSharesList'
import type { ShareHost } from './host'
import { setShareHost } from './shareStore'

afterEach(() => setShareHost(null))

const row = {
  id: 'x',
  noteId: 'n',
  title: 'plans',
  createdAt: Date.now(),
  expiresAt: Date.now() + 120_000,
  opens: 0,
  lastOpenedAt: null,
  password: null,
} as unknown as ShareRow

describe('ActiveSharesList', () => {
  it('Copy message and Stop sharing are 44px tall on phones, a little apart, as they were on laptops', () => {
    setShareHost({ stop: async () => {}, messageFor: () => '' } as unknown as ShareHost)
    render(<ActiveSharesList shares={[row]} />)
    const copy = screen.getByRole('button', { name: 'Copy message for plans' })
    const stop = screen.getByRole('button', { name: 'Stop sharing plans' })
    for (const b of [copy, stop]) {
      expect(b.className).toContain('max-sm:min-h-11')
      // The laptop popover keeps its small buttons.
      expect(b.className).toContain('py-0.5')
    }
    expect(copy.parentElement!.className).toContain('max-sm:gap-2')
  })

  it('names each share’s buttons after its note, so two shares’ buttons can be told apart', () => {
    setShareHost({ stop: async () => {}, messageFor: () => '' } as unknown as ShareHost)
    render(<ActiveSharesList shares={[row, { ...row, id: 'y', title: 'groceries' }]} />)
    for (const title of ['plans', 'groceries']) {
      expect(screen.getByRole('button', { name: `Copy message for ${title}` })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: `Stop sharing ${title}` })).toBeInTheDocument()
    }
  })

  it('says the message was copied, each time it’s copied', async () => {
    setShareHost({ stop: async () => {}, messageFor: () => 'MESSAGE' } as unknown as ShareHost)
    // userEvent.setup() installs its own clipboard; replace it afterwards with a spy.
    const user = userEvent.setup()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<ActiveSharesList shares={[row]} />)
    await user.click(screen.getByRole('button', { name: 'Copy message for plans' }))
    expect(writeText).toHaveBeenCalledWith('MESSAGE')
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Message copied')
    // Gone with the tick, so copying again is said again.
    await vi.waitFor(() => expect(status).toBeEmptyDOMElement(), { timeout: 3000 })
  })
})

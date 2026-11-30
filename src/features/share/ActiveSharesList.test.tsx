import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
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
    const copy = screen.getByRole('button', { name: 'Copy message' })
    const stop = screen.getByRole('button', { name: 'Stop sharing' })
    for (const b of [copy, stop]) {
      expect(b.className).toContain('max-sm:min-h-11')
      // The laptop popover keeps its small buttons.
      expect(b.className).toContain('py-0.5')
    }
    expect(copy.parentElement!.className).toContain('max-sm:gap-2')
  })
})

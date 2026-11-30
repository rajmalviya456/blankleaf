import { act, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('./ReadabilityPanel')
  vi.resetModules()
  vi.restoreAllMocks()
})

describe('the Readability panel’s code', () => {
  it('says so when it can’t download, and closes, ready to try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('./ReadabilityPanel', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    const { ReadabilityLoader } = await import('./ReadabilityLoader')
    const { readabilityStore } = await import('./readabilityStore')
    const { toastStore } = await import('../../ui/toast')
    render(<ReadabilityLoader noteId="n1" />)
    act(() => readabilityStore.getState().open('n1'))
    await waitFor(() =>
      expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
        'Couldn’t open Readability — check your connection, then try again.',
      ]),
    )
    expect(readabilityStore.getState().noteId).toBeNull()
  })
})

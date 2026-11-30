import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { CommandPalette } from './CommandPalette'
import { PaletteLoading } from './PaletteLoading'

/** The stand-in while the palette's code loads, then the palette itself once it arrives. */
const Palette = ({ loaded }: { loaded: boolean }) =>
  loaded ? <CommandPalette /> : <PaletteLoading />

describe('typing while the command palette loads', () => {
  it('keeps every letter, typed before the palette arrived and after', async () => {
    const store = initStore(createAppStore())
    store.getState().setUi({ paletteOpen: true })
    const user = userEvent.setup({ delay: null })
    const { rerender } = render(<Palette loaded={false} />)
    await user.keyboard('Sett')
    rerender(<Palette loaded />)
    await user.keyboard('ings')
    // Anything the palette put off until later has run by now.
    await act(() => new Promise((r) => setTimeout(r, 10)))
    expect(screen.getByRole('combobox', { name: 'Command palette' })).toHaveValue('Settings')
  })
})

describe('notes in the command palette', () => {
  it('a title too long for its row shows in full on hover', async () => {
    const store = initStore(createAppStore())
    const long = 'Minutes of the planning meeting about the spring garden party'
    store.getState().newNote({ title: long, content: 'the agenda' })
    store.getState().setUi({ paletteOpen: true })
    render(<CommandPalette />)
    const option = await screen.findByRole('option', { name: long })
    expect(within(option).getByText(long)).toHaveAttribute('title', long)
  })
})

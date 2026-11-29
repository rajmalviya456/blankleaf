import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createAppStore, initStore, useAppStore } from '../../store/store'
import { PaletteLoading } from './PaletteLoading'

function Page() {
  const open = useAppStore((s) => s.ui.paletteOpen)
  return (
    <>
      <button type="button">Opener</button>
      {open && <PaletteLoading />}
    </>
  )
}

describe('PaletteLoading', () => {
  it('Escape before the palette has loaded puts focus back where it was', async () => {
    const store = initStore(createAppStore())
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Opener' })
    opener.focus()
    act(() => store.getState().setUi({ paletteOpen: true }))
    expect(screen.getByRole('combobox', { name: 'Command palette' })).toHaveFocus()
    await userEvent.setup().keyboard('{Escape}')
    expect(screen.queryByRole('combobox', { name: 'Command palette' })).toBeNull()
    expect(opener).toHaveFocus()
  })
})

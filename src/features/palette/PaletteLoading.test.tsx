import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createAppStore, initStore, useAppStore } from '../../store/store'
import { PaletteLoading } from './PaletteLoading'
import { takePendingSubmit } from './pendingQuery'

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

  it('an Escape that only cancels Japanese or Chinese input keeps the palette open', () => {
    const store = initStore(createAppStore())
    store.getState().setUi({ paletteOpen: true })
    render(<Page />)
    const box = screen.getByRole('combobox', { name: 'Command palette' })
    fireEvent.keyDown(box, { key: 'Escape', isComposing: true })
    fireEvent.keyDown(box, { key: 'Escape', keyCode: 229 })
    expect(store.getState().ui.paletteOpen).toBe(true)
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(store.getState().ui.paletteOpen).toBe(false)
  })

  it('an Enter that only confirms Japanese or Chinese input runs nothing', () => {
    initStore(createAppStore()).getState().setUi({ paletteOpen: true })
    render(<Page />)
    const box = screen.getByRole('combobox', { name: 'Command palette' })
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
    expect(takePendingSubmit()).toBe(false)
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })
    expect(takePendingSubmit()).toBe(false)
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(takePendingSubmit()).toBe(true)
  })
})

import * as Dialog from '@radix-ui/react-dialog'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../tests/media'
import { DialogSurface } from './DialogSurface'

let media: ReturnType<typeof stubMedia>
afterEach(() => media?.restore())
const tick = () => act(() => new Promise((r) => setTimeout(r, 20)))

function Sheet({ className = 'fixed w-80', menu = false }: { className?: string; menu?: boolean }) {
  return (
    <Dialog.Root defaultOpen>
      <Dialog.Portal>
        <DialogSurface aria-describedby={undefined} className={className}>
          <Dialog.Title>Settings</Dialog.Title>
          {menu && (
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger>Theme</DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                {/* Stays open through the drag, as on touch screens (Radix waits for a click
                    before closing on an outside tap, and a drag never clicks). */}
                <DropdownMenu.Content onPointerDownOutside={(e) => e.preventDefault()}>
                  <DropdownMenu.Item>Dark</DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const sheet = () => document.querySelector<HTMLElement>('[data-surface="sheet"]')!
const handle = () => screen.getByTestId('sheet-handle')

describe('dragging a sheet', () => {
  it('follows the finger with no transition, and springs back after', () => {
    media = stubMedia({ phone: true })
    render(<Sheet />)
    fireEvent.pointerDown(handle(), { clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(handle(), { clientY: 130, pointerId: 1 })
    expect(sheet().style.transform).toBe('translateY(30px)')
    expect(sheet().style.transition).toBe('none')
    fireEvent.pointerUp(handle(), { clientY: 130, pointerId: 1 })
    expect(sheet().style.transform).toBe('')
    expect(sheet().style.transition).toBe('')
  })

  it('closes the sheet even when a popup inside it is open', async () => {
    media = stubMedia({ phone: true })
    render(<Sheet menu />)
    await tick()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Theme' }), { key: 'Enter' })
    await tick()
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(handle(), { clientY: 100, pointerId: 1 })
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerMove(handle(), { clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(handle(), { clientY: 300, pointerId: 1 })
    await tick()
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  })

  it('drops z-[…] placement classes on the sheet', () => {
    media = stubMedia({ phone: true })
    render(<Sheet className="fixed z-[60] w-80" />)
    expect(sheet().className).not.toContain('z-[60]')
  })
})

describe('flicking a sheet away', () => {
  /** Moves the handle to each `[ms, clientY]` in turn, on a clock that reads `ms`, and lets go at the last. */
  async function drag(...steps: [number, number][]) {
    media = stubMedia({ phone: true })
    render(<Sheet />)
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    try {
      steps.forEach(([ms, y], i) => {
        now = ms
        const at = { clientY: y, pointerId: 1 }
        if (i === 0) fireEvent.pointerDown(handle(), at)
        else if (i < steps.length - 1) fireEvent.pointerMove(handle(), at)
        else fireEvent.pointerUp(handle(), at)
      })
    } finally {
      clock.mockRestore()
    }
    await tick()
    return screen.queryByRole('dialog', { name: 'Settings' })
  }

  it('closes it after a pause on the handle: how fast the finger was going as it let go counts', async () => {
    // A rest of 400ms, then 70px in 60ms.
    expect(await drag([0, 100], [400, 100], [430, 135], [460, 170])).toBeNull()
  })

  it('a slow drag short of the distance springs back', async () => {
    expect(await drag([0, 100], [200, 120], [400, 140], [600, 160], [700, 170])).not.toBeNull()
  })

  it('a flick that stopped before letting go springs back', async () => {
    expect(await drag([0, 100], [30, 135], [60, 170], [300, 170])).not.toBeNull()
  })
})

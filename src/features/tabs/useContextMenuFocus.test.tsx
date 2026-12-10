import * as ContextMenu from '@radix-ui/react-context-menu'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { useContextMenuFocus } from './useContextMenuFocus'

type Menu = ReturnType<typeof useContextMenuFocus>

function Menu({ onAction }: { onAction?: (m: Menu) => void }) {
  const m = useContextMenuFocus('button')
  const { trigger } = m
  return (
    <ContextMenu.Root open={m.open} onOpenChange={m.onOpenChange}>
      <ContextMenu.Trigger
        asChild
        ref={trigger}
        onPointerDown={m.onPointerDown}
        onKeyDown={m.onKeyDown}
      >
        <div>
          <button>Row</button>
          <button onClick={m.close}>Shut</button>
          <output>{m.open ? 'open' : 'shut'}</output>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content onCloseAutoFocus={m.onCloseAutoFocus}>
          <ContextMenu.Item onSelect={() => onAction?.(m)}>Act</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function setup(onAction?: (m: Menu) => void) {
  const user = userEvent.setup()
  render(
    <>
      <button>Elsewhere</button>
      <Menu onAction={onAction} />
    </>,
  )
  return {
    user,
    row: screen.getByRole('button', { name: 'Row' }),
    elsewhere: screen.getByRole('button', { name: 'Elsewhere' }),
  }
}

describe('useContextMenuFocus', () => {
  it('goes back to what had focus when the menu opened', async () => {
    const { user, elsewhere, row } = setup()
    elsewhere.focus()
    fireEvent.contextMenu(row)
    expect(await screen.findByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(elsewhere)
  })

  it('remembers what had focus as a press began, not what the press focused', async () => {
    let from: Element | null = null
    const { user, elsewhere, row } = setup((m) => (from = m.openedFrom()))
    elsewhere.focus()
    fireEvent.pointerDown(row)
    row.focus()
    fireEvent.contextMenu(row)
    await user.click(await screen.findByRole('menuitem', { name: 'Act' }))
    expect(from).toBe(elsewhere)
    expect(document.activeElement).toBe(elsewhere)
  })

  it('falls back to the trigger’s own element when the opener can’t take focus', async () => {
    const { user, elsewhere, row } = setup()
    elsewhere.focus()
    fireEvent.contextMenu(row)
    await screen.findByRole('menu')
    ;(elsewhere as HTMLButtonElement).disabled = true
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(row)
  })

  it('runs afterClose once the menu has closed, instead of moving focus', async () => {
    let ran = 0
    const { user, row } = setup((m) => {
      m.afterClose(() => {
        ran++
        expect(screen.queryByRole('menu')).toBeNull()
      })
    })
    row.focus()
    fireEvent.contextMenu(row)
    await user.click(await screen.findByRole('menuitem', { name: 'Act' }))
    expect(ran).toBe(1)
    // Only once: closing again puts focus back as usual.
    fireEvent.contextMenu(row)
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    expect(ran).toBe(1)
    expect(document.activeElement).toBe(row)
  })

  it('closes from outside', async () => {
    const { row } = setup()
    fireEvent.contextMenu(row)
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('button', { name: 'Shut', hidden: true }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('shut')
  })

  // Chrome opens the menu from the menu key itself; the stand-in for Safari waits a task to see
  // whether it did. A busy browser runs the Escape that closes the menu before that task.
  it('stays shut when the menu key’s menu is closed before the fallback runs', async () => {
    const { row } = setup()
    row.focus()
    fireEvent.keyDown(row, { key: 'ContextMenu' })
    fireEvent.contextMenu(row)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('shut')
  })

  it('opens from the menu key where the browser doesn’t', async () => {
    const { row } = setup()
    row.focus()
    fireEvent.keyDown(row, { key: 'ContextMenu' })
    expect(await screen.findByRole('menu')).toBeInTheDocument()
  })
})

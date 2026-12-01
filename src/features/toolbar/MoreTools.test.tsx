import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NotePad } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import * as actions from '../backup/actions'
import type { PadHost } from '../pad/padHost'
import { padStore, setPadHost } from '../pad/padStore'
import { StartPadDialog } from '../pad/StartPadDialog'
import { printStore } from '../print/printStore'
import { shareStore } from '../share/shareStore'
import { MoreTools } from './MoreTools'

afterEach(() => {
  vi.restoreAllMocks()
  toastStore.getState().clear()
  act(() => {
    printStore.getState().close()
    shareStore.getState().close()
    padStore.getState().close()
  })
  setPadHost(null)
})

function setup(
  fold: number,
  { markdown = false, pad }: { markdown?: boolean; pad?: NotePad } = {},
) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({
    content: 'hello',
    ...(markdown && { mode: 'markdown' as const }),
    ...(pad && { pad }),
  })
  render(<MoreTools noteId={id} fold={fold} view={null} />)
  return { s, id, store, user: userEvent.setup() }
}
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'More tools' }))
  return screen.findByRole('menu')
}
const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((el) => el.textContent?.trim())

describe('More tools', () => {
  it('on a touch screen a swipe that starts on it just scrolls, and a tap opens it', () => {
    setup(1)
    const button = screen.getByRole('button', { name: 'More tools' })
    // The browser takes the touch for scrolling the tool row: pointercancel, no click.
    fireEvent.pointerDown(button, { pointerType: 'touch' })
    fireEvent.pointerCancel(button, { pointerType: 'touch' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.pointerDown(button, { pointerType: 'touch', clientX: 20, clientY: 20 })
    fireEvent.pointerUp(button, { pointerType: 'touch', clientX: 21, clientY: 20 })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('fits the space it has and scrolls, at any size (a phone held sideways)', async () => {
    const { user } = setup(3)
    const menu = await open(user)
    expect(menu).toHaveClass(
      'max-h-[var(--radix-dropdown-menu-content-available-height)]',
      'overflow-y-auto',
    )
  })

  it('holds the note actions once they are folded away', async () => {
    const { user } = setup(1)
    const menu = await open(user)
    expect(names(menu)).toEqual([
      'Copy all text',
      'Download',
      'Print or save as PDF…',
      'Share via link…',
      'Start live pad…',
      'Move to Trash',
    ])
  })

  it('starts a live pad from a note, and stops it once it is the owner’s live pad', async () => {
    const { user, id } = setup(1)
    await user.click(within(await open(user)).getByRole('menuitem', { name: 'Start live pad…' }))
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'start' })
  })

  it('offers Stop live pad… on the owner’s live pad', async () => {
    const { user, id } = setup(1, { pad: { id: 'p1', role: 'owner', state: 'live' } })
    const menu = await open(user)
    expect(within(menu).queryByRole('menuitem', { name: 'Start live pad…' })).toBeNull()
    await user.click(within(menu).getByRole('menuitem', { name: 'Stop live pad…' }))
    expect(padStore.getState().dialog).toEqual({ noteId: id, mode: 'stop' })
  })

  it('a guest sees "Leave pad…"; confirming leaves and the note becomes a read-only "Left pad" copy', async () => {
    const { user, id, store, s } = setup(1, { pad: { id: 'p1', role: 'guest', state: 'live' } })
    // As the real host's leave does: the note stays, its pad marked left.
    const leave = vi.fn(async (padId: string) => {
      const note = s().notes[id]
      store.setState({
        notes: {
          ...s().notes,
          [id]: { ...note, pad: { id: padId, role: 'guest', state: 'left', endedAt: 1 } },
        },
      })
    })
    setPadHost({ leave, subscribe: () => () => {}, getName: () => 'Guest' } as unknown as PadHost)
    render(<StartPadDialog />)
    const menu = await open(user)
    expect(within(menu).queryByRole('menuitem', { name: 'Start live pad…' })).toBeNull()
    await user.click(within(menu).getByRole('menuitem', { name: 'Leave pad…' }))
    const dialog = await screen.findByRole('dialog', { name: /leave pad/i })
    expect(within(dialog).getByText(/read-only/i)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: /^leave pad$/i }))
    expect(leave).toHaveBeenCalledWith('p1')
    await vi.waitFor(() => expect(padStore.getState().dialog).toBeNull())
    expect(s().notes[id].pad).toMatchObject({ role: 'guest', state: 'left' })
    // A left copy can't be started, stopped or left again.
    const after = await open(user)
    for (const name of ['Start live pad…', 'Stop live pad…', 'Leave pad…'])
      expect(within(after).queryByRole('menuitem', { name })).toBeNull()
  })

  it('adds the font and text size when those fold too', async () => {
    const { user } = setup(2)
    const menu = await open(user)
    expect(names(menu).slice(0, 3)).toEqual(['Font', 'Smaller text', 'Larger text'])
  })

  it('adds zen mode and the date when the last group folds', async () => {
    const { user } = setup(3)
    const menu = await open(user)
    expect(names(menu).slice(0, 2)).toEqual(['Insert date and time', 'Zen mode'])
  })

  it('leaves out the date for Markdown notes, which have no text tools', async () => {
    const { user } = setup(3, { markdown: true })
    const menu = await open(user)
    expect(names(menu)[0]).toBe('Zen mode')
  })

  it('opens Share and Print for this note', async () => {
    const { user, id } = setup(1)
    await user.click(within(await open(user)).getByRole('menuitem', { name: 'Share via link…' }))
    expect(shareStore.getState().dialogNoteId).toBe(id)
    await user.click(
      within(await open(user)).getByRole('menuitem', { name: 'Print or save as PDF…' }),
    )
    expect(printStore.getState().noteId).toBe(id)
  })

  it('moves the note to Trash with an Undo, in the danger colour', async () => {
    const { user, s, id } = setup(1)
    const trash = within(await open(user)).getByRole('menuitem', { name: 'Move to Trash' })
    expect(trash).toHaveClass('text-danger')
    expect(trash).not.toHaveClass('text-fg')
    await user.click(trash)
    expect(s().notes[id].deletedAt).not.toBeNull()
    expect(toastStore.getState().toasts.at(-1)?.action?.label).toBe('Undo')
  })

  it('downloads in each format from the Download submenu', async () => {
    const save = vi.spyOn(actions, 'exportNote').mockImplementation(() => {})
    const { user, id } = setup(1)
    const menu = await open(user)
    within(menu).getByRole('menuitem', { name: 'Download' }).focus()
    await user.keyboard('{ArrowRight}')
    await user.click(await screen.findByRole('menuitem', { name: 'Original format' }))
    expect(save).toHaveBeenCalledWith(id)
  })

  it('changes the text size and stays open for another step', async () => {
    const { user, s, id } = setup(2)
    const menu = await open(user)
    await user.click(within(menu).getByRole('menuitem', { name: 'Larger text' }))
    await user.click(within(menu).getByRole('menuitem', { name: 'Larger text' }))
    expect(s().notes[id].fontSize).toBe(s().settings.editorFontSize + 2)
    expect(within(menu).getByText(String(s().settings.editorFontSize + 2))).toBeInTheDocument()
  })

  it('picks a font for this note from the Font submenu', async () => {
    const { user, s, id } = setup(2)
    within(await open(user))
      .getByRole('menuitem', { name: 'Font' })
      .focus()
    await user.keyboard('{ArrowRight}')
    await user.click(await screen.findByRole('menuitemradio', { name: 'Serif' }))
    expect(s().notes[id].font).toBe('serif')
  })
})

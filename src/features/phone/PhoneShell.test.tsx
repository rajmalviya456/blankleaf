import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { phoneStore } from './phoneStore'
import { setShareHost } from '../share/shareStore'
import type { ShareHost } from '../share/host'

let media: ReturnType<typeof stubMedia>
beforeEach(() => phoneStore.setState({ stack: [], previewByTab: {} }))
afterEach(() => media?.restore())

function setup(phone = true) {
  media = stubMedia({ phone })
  const store = initStore(createAppStore())
  const s = () => store.getState()
  render(<App />)
  return { s, user: userEvent.setup() }
}
const topBar = () => screen.getByRole('banner', { name: 'Note bar' })

describe('PhoneShell', () => {
  it('phone: top bar instead of tab strip, rail and status bar', async () => {
    const { s } = setup()
    act(() => void s().newNote())
    expect(await screen.findByRole('banner', { name: 'Note bar' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: 'Open notes' })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Sidebar' })).toBeNull()
    expect(screen.queryByRole('contentinfo', { name: 'Status bar' })).toBeNull()
  })

  it('laptop: existing layout untouched', () => {
    const { s } = setup(false)
    act(() => void s().newNote())
    expect(screen.getByRole('tablist', { name: 'Open notes' })).toBeInTheDocument()
    expect(screen.queryByRole('banner', { name: 'Note bar' })).toBeNull()
  })

  it('title shows the note and opens the tabs sheet', async () => {
    const { s, user } = setup()
    act(() => {
      const id = s().newNote()
      s().updateContent(id, 'Sprint sync\nmore')
    })
    await user.click(
      await within(await screen.findByRole('banner', { name: 'Note bar' })).findByRole('button', {
        name: 'Open tabs: Sprint sync',
      }),
    )
    expect(phoneStore.getState().stack).toEqual(['tabs'])
  })

  it('with no note open: "Blankleaf" title and a New note button', async () => {
    setup()
    expect(
      await within(await screen.findByRole('banner', { name: 'Note bar' })).findByRole('button', {
        name: 'Open tabs: Blankleaf',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New note' })).toBeInTheDocument()
  })

  it('Library and Note menu buttons open their overlays', async () => {
    const { s, user } = setup()
    act(() => void s().newNote())
    await user.click(
      await within(await screen.findByRole('banner', { name: 'Note bar' })).findByRole('button', {
        name: 'Library',
      }),
    )
    expect(phoneStore.getState().stack).toEqual(['library'])
    // The Library covers the screen; close it, then open the note menu.
    act(() => phoneStore.getState().closeAll())
    await user.click(within(topBar()).getByRole('button', { name: 'Note menu' }))
    expect(phoneStore.getState().stack).toEqual(['menu'])
  })

  it('Preview toggle is markdown-only and never changes the saved (laptop) view', async () => {
    const { s, user } = setup()
    let id = ''
    act(() => {
      id = s().newNote()
      s().updateContent(id, '# Title')
    })
    expect(
      within(await screen.findByRole('banner', { name: 'Note bar' })).queryByRole('button', {
        name: 'Preview',
      }),
    ).toBeNull()
    act(() => {
      s().setNoteMode(id, 'markdown')
      s().setViewState(id, { previewMode: 'split' })
    })
    // split on the laptop shows Edit on the phone
    expect(document.querySelector('.cm-editor')).not.toBeNull()
    await user.click(within(topBar()).getByRole('button', { name: 'Preview' }))
    expect(await screen.findByRole('article', { name: 'Markdown preview' })).toBeInTheDocument()
    expect(document.querySelector('.cm-editor')).toBeNull()
    expect(s().session.perTab[id].previewMode).toBe('split')
    await user.click(within(topBar()).getByRole('button', { name: 'Edit' }))
    expect(document.querySelector('.cm-editor')).not.toBeNull()
  })

  it('"Not saved" explains itself without also opening the tabs, and is announced', async () => {
    const { s, user } = setup()
    act(() => void s().newNote())
    const bar = await screen.findByRole('banner', { name: 'Note bar' })
    act(() => s().setSaveStatus('error', 'Disk full'))
    // Its own button, not one inside the title button.
    const notSaved = within(bar).getByRole('button', { name: 'Not saved' })
    expect(notSaved.closest('button')?.parentElement?.closest('button')).toBeNull()
    await user.click(notSaved)
    expect(phoneStore.getState().stack).toEqual([])
    expect(within(bar).getByRole('status')).toHaveTextContent('Not saved')
    act(() => s().setSaveStatus('saving'))
    // Shown, but not announced on every pause in typing.
    expect(within(bar).getByRole('status')).toHaveTextContent('')
    expect(bar).toHaveTextContent('Saving…')
  })

  it('pressing "Not saved" again says why again, in the same one toast', async () => {
    const { s, user } = setup()
    act(() => void s().newNote())
    const bar = await screen.findByRole('banner', { name: 'Note bar' })
    act(() => toastStore.getState().clear())
    act(() => s().setSaveStatus('error', 'Disk full'))
    const notSaved = within(bar).getByRole('button', { name: 'Not saved' })
    await user.click(notSaved)
    await user.click(notSaved)
    await user.click(notSaved)
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual(['Disk full'])
  })

  it('a file dropped on the note opens as a note of its own (narrow windows too)', async () => {
    const { s } = setup()
    act(() => void s().newNote({ content: 'My note' }))
    await screen.findByRole('banner', { name: 'Note bar' })
    const file = new File(['DROPPED'], 'd.txt', { type: 'text/plain' })
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [file], types: ['Files'], getData: () => '', dropEffect: 'copy' },
    })
    act(() => void document.querySelector('.cm-line')!.dispatchEvent(drop))
    await waitFor(() =>
      expect(Object.values(s().notes).some((n) => n.content === 'DROPPED')).toBe(true),
    )
    expect(Object.values(s().notes).some((n) => n.content === 'My note')).toBe(true)
  })

  it('save state: hidden when saved, "Saving…" while saving, "Not saved" on error', async () => {
    const { s } = setup()
    act(() => void s().newNote())
    const bar = await screen.findByRole('banner', { name: 'Note bar' })
    expect(within(bar).queryByText('Saving…')).toBeNull()
    act(() => s().setSaveStatus('saving'))
    expect(within(bar).getByText('Saving…')).toBeInTheDocument()
    act(() => s().setSaveStatus('error', 'Disk full'))
    expect(within(bar).getByRole('button', { name: 'Not saved' })).toBeInTheDocument()
  })

  it('the save state lies over the end of the title, so the title keeps its width as it comes and goes', async () => {
    const { s } = setup()
    act(() => void s().newNote())
    const bar = await screen.findByRole('banner', { name: 'Note bar' })
    const title = within(bar).getByRole('button', { name: /^Open tabs:/ })
    // What shares the bar's row with the title: the same whatever the save state.
    const row = () => [...bar.children]
    const before = row()
    act(() => s().setSaveStatus('saving'))
    expect(row()).toEqual(before)
    const saving = within(bar).getByText('Saving…')
    expect(saving).toHaveClass('absolute')
    expect(title.parentElement).toContainElement(saving)
    act(() => s().setSaveStatus('error', 'Disk full'))
    expect(row()).toEqual(before)
    const notSaved = within(bar).getByRole('button', { name: 'Not saved' })
    expect(notSaved).toHaveClass('absolute', 'h-11')
    expect(title.parentElement).toContainElement(notSaved)
    act(() => s().setSaveStatus('saved'))
    expect(row()).toEqual(before)
  })

  it('sharing dot on Library and Note menu only while a share is active', async () => {
    const { s } = setup()
    act(() => void s().newNote())
    const bar = await screen.findByRole('banner', { name: 'Note bar' })
    expect(within(bar).getByRole('button', { name: 'Library' })).toBeInTheDocument()
    const rows = [{ id: 'x', title: 't', expiresAt: Date.now() + 60_000 }]
    act(() =>
      setShareHost({ subscribe: () => () => {}, active: () => rows } as unknown as ShareHost),
    )
    // re-render by toggling a store value the bar reads
    act(() => s().setSaveStatus('saved'))
    act(() => void s().newNote())
    expect(within(topBar()).getByRole('button', { name: 'Library · sharing' })).toBeInTheDocument()
    expect(
      within(topBar()).getByRole('button', { name: 'Note menu · sharing' }),
    ).toBeInTheDocument()
    act(() => setShareHost(null))
  })

  // Forced colours (Windows high contrast) drop backgrounds: the dot keeps a mark of its own,
  // in the button's text colour, so "sharing" doesn't vanish.
  it('the sharing dot shows in forced colours', async () => {
    const { s } = setup()
    act(() => void s().newNote())
    const rows = [{ id: 'x', title: 't', expiresAt: Date.now() + 60_000 }]
    act(() =>
      setShareHost({ subscribe: () => () => {}, active: () => rows } as unknown as ShareHost),
    )
    act(() => void s().newNote())
    const library = within(topBar()).getByRole('button', { name: 'Library · sharing' })
    const dot = library.querySelector('span[aria-hidden]')
    expect(dot).toHaveClass('forced-color-adjust-none', 'forced-colors:bg-current')
    act(() => setShareHost(null))
  })
})

import { act, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createAppStore, getStore, initStore } from '../../store/store'
import { TabBar } from '../tabs/TabBar'
import { Toolbar } from '../toolbar/Toolbar'
import type { NotePad } from '../../domain/types'

function setup(pad?: NotePad) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: 'Plans', ...(pad ? { pad } : {}) })
  render(
    <>
      <TabBar />
      <Toolbar noteId={id} />
    </>,
  )
  const setPad = (p: NotePad | undefined) =>
    act(() => getStore().setState({ notes: { ...s().notes, [id]: { ...s().notes[id], pad: p } } }))
  return { id, setPad }
}

describe('a live pad shows it is live', () => {
  it('the toolbar button says Live, and its name says so too', () => {
    setup({ id: 'p', role: 'owner', state: 'live' })
    const button = screen.getByRole('button', { name: /^Live.*Stop live pad…/ })
    expect(button).toHaveTextContent('Live')
  })

  it('for a guest, Live and Leave pad', () => {
    setup({ id: 'p', role: 'guest', state: 'live' })
    expect(screen.getByRole('button', { name: /^Live.*Leave pad…/ })).toHaveTextContent('Live')
  })

  it('the note’s tab is marked live', () => {
    setup({ id: 'p', role: 'owner', state: 'live' })
    const tab = screen.getByRole('tab', { name: /Plans/ })
    expect(within(tab).getByRole('img', { name: 'Live pad' })).toBeInTheDocument()
  })

  it('no sign before it starts or after it ends', () => {
    const { setPad } = setup()
    expect(screen.getByRole('button', { name: 'Start live pad…' })).not.toHaveTextContent('Live')
    expect(screen.queryByRole('img', { name: 'Live pad' })).toBeNull()
    setPad({ id: 'p', role: 'owner', state: 'closed', endedAt: 1 })
    expect(screen.queryByRole('img', { name: 'Live pad' })).toBeNull()
    expect(screen.queryByText('Live')).toBeNull()
  })
})

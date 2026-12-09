import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { createAppStore, initStore } from '../../store/store'
import { phoneStore } from '../phone/phoneStore'
import { freshPhoneHistory } from '../../../tests/phone'

beforeEach(() => freshPhoneHistory({ previewByTab: {} }))

describe('Unpin and close in the phone’s Tabs sheet', () => {
  it('moves focus on as ✕ does: the next row’s Close, else the one before, else the sheet’s first control', async () => {
    stubMedia({ phone: true })
    const store = initStore(createAppStore())
    const s = () => store.getState()
    for (const title of ['alpha', 'beta', 'gamma']) s().togglePin(s().newNote({ content: title }))
    render(<App />)
    const user = userEvent.setup()
    act(() => phoneStore.getState().open('tabs'))
    const sheet = await screen.findByRole('dialog', { name: 'Open tabs' })
    const close = (name: string) => within(sheet).getByRole('button', { name: `Close ${name}` })
    const unpinAndClose = async (name: string) => {
      await user.click(close(name))
      const prompt = await screen.findByRole('alertdialog', { name: `Unpin “${name}”?` })
      await user.click(within(prompt).getByRole('button', { name: 'Unpin and close' }))
      await waitFor(() => expect(prompt).not.toBeInTheDocument())
    }
    await unpinAndClose('alpha')
    await waitFor(() => expect(close('beta')).toHaveFocus())
    await unpinAndClose('gamma')
    await waitFor(() => expect(close('beta')).toHaveFocus())
    await unpinAndClose('beta')
    await waitFor(() =>
      expect(within(sheet).getByRole('button', { name: 'New note' })).toHaveFocus(),
    )
  })
})

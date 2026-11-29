import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createAppStore, initStore } from '../../store/store'
import { useAppDialogsOnStack } from './useAppDialogsOnStack'

describe('app dialogs on the phone’s back stack', () => {
  it('the phone layout doesn’t redraw for each letter typed in the palette or each save', () => {
    const store = initStore(createAppStore())
    let renders = 0
    function Shell() {
      renders++
      useAppDialogsOnStack()
      return null
    }
    render(<Shell />)
    act(() => store.getState().setUi({ paletteOpen: true }))
    const before = renders
    act(() => store.getState().setUi({ paletteQuery: 'set' }))
    act(() => store.getState().setSaveStatus('saving'))
    act(() => store.getState().setSaveStatus('saved'))
    expect(renders).toBe(before)
  })
})

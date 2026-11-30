import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('./dictation')
  vi.resetModules()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('voice typing’s listening code', () => {
  it('says so when it can’t download, and nothing starts listening', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('./dictation', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    const { acceptVoiceConsent, voiceStore } = await import('./voice')
    const { toastStore } = await import('../../ui/toast')
    const { setActiveView } = await import('../editor/activeView')
    const view = new EditorView({ state: EditorState.create({ doc: '' }) })
    setActiveView(view)
    acceptVoiceConsent()
    await vi.waitFor(() =>
      expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
        'Voice typing couldn’t start. Check your connection, then try again.',
      ]),
    )
    expect(voiceStore.getState().listening).toBe(false)
    view.destroy()
  })
})

import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LANGUAGES } from '../../domain/languages'

afterEach(() => {
  vi.doUnmock('./transforms')
  vi.resetModules()
  vi.restoreAllMocks()
})

describe('the text tools as menus list them', () => {
  it('name every transform there is, in the same order', async () => {
    const { TRANSFORM_IDS, TRANSFORM_LABELS } = await import('./textTools')
    const { TRANSFORMS } = await import('./transforms')
    expect(TRANSFORM_IDS).toEqual(Object.keys(TRANSFORMS))
    for (const id of TRANSFORM_IDS) expect(TRANSFORMS[id].label).toBe(TRANSFORM_LABELS[id])
  })

  it('offer Format code for exactly the languages a formatter can read', async () => {
    const { canFormat } = await import('./textTools')
    const formatCode = await import('./formatCode')
    for (const { id } of LANGUAGES) expect(canFormat(id), id).toBe(formatCode.canFormat(id))
  })

  it('say so when a tool’s code can’t download, and leave the note as it was', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('./transforms', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    const { runTransform } = await import('./textTools')
    const { toastStore } = await import('../../ui/toast')
    const view = new EditorView({ state: EditorState.create({ doc: '{"a":1}' }) })
    await runTransform(view, 'json.format')
    expect(view.state.doc.toString()).toBe('{"a":1}')
    expect(toastStore.getState().toasts.map((t) => t.msg)).toEqual([
      'Couldn’t load that tool. Check your connection, then try again.',
    ])
    view.destroy()
  })
})

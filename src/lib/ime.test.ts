import { composing } from './ime'

import { keydown } from '../../tests/keys'

describe('composing', () => {
  it('is true while an input method composes, from the browser event itself', () => {
    expect(composing(keydown({ key: 'Enter', isComposing: true }))).toBe(true)
  })

  it('is true for the key Safari sends as it ends composing (keyCode 229)', () => {
    expect(composing(keydown({ key: 'Enter' }, 229))).toBe(true)
  })

  it('reads a React key event through its browser event', () => {
    expect(composing({ nativeEvent: keydown({ key: 'Enter' }, 229) })).toBe(true)
    expect(composing({ nativeEvent: keydown({ key: 'Enter' }) })).toBe(false)
  })

  it('is false for ordinary keys', () => {
    expect(composing(keydown({ key: 'Enter' }))).toBe(false)
    expect(composing(keydown({ key: 'Escape' }))).toBe(false)
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { focusIsFree } from './focusIsFree'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('focusIsFree', () => {
  it('is free while focus is on the page itself', () => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.activeElement).toBe(document.body)
    expect(focusIsFree()).toBe(true)
  })

  it('isn’t while something has focus', () => {
    const b = document.body.appendChild(document.createElement('button'))
    b.focus()
    expect(focusIsFree()).toBe(false)
  })

  it('checks the element it’s given', () => {
    const b = document.createElement('button')
    expect(focusIsFree(null)).toBe(true)
    expect(focusIsFree(document.body)).toBe(true)
    expect(focusIsFree(b)).toBe(false)
  })
})

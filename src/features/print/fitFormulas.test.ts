import { afterEach, describe, expect, it, vi } from 'vitest'
import { measureFormulas } from './fitFormulas'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/** A print view with one display formula `width` px wide in math `fontSize` px high. */
function printView(width: number, fontSize = '20px') {
  const root = document.createElement('div')
  root.id = 'print-root'
  root.innerHTML = '<div class="katex-display"><span class="katex"><math></math></span></div>'
  document.body.append(root)
  const box = root.querySelector<HTMLElement>('.katex-display')!
  const math = root.querySelector('math')!
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (el) => ({ fontSize: el === math ? fontSize : '16px' }) as CSSStyleDeclaration,
  )
  let measuring: boolean | null = null
  vi.spyOn(box, 'getBoundingClientRect').mockImplementation(() => {
    // Measured while the print view is laid out (hidden) on screen.
    measuring = 'measuring' in root.dataset
    return { width } as DOMRect
  })
  return { root, box, measuring: () => measuring }
}

describe('a formula wider than the page', () => {
  it('records each display formula’s width in ems, for the print styles to fit it to the page', () => {
    const { root, box, measuring } = printView(1250)
    measureFormulas(root)
    expect(box.style.getPropertyValue('--formula-width')).toBe('62.5')
    expect(measuring()).toBe(true)
    expect('measuring' in root.dataset).toBe(false)
  })

  it('rounds up, so the fitted formula is never a hair too wide', () => {
    const { root, box } = printView(1001, '20px')
    measureFormulas(root)
    expect(box.style.getPropertyValue('--formula-width')).toBe('50.05')
  })

  it('leaves a formula that took no room alone', () => {
    const { root, box } = printView(0)
    measureFormulas(root)
    expect(box.style.getPropertyValue('--formula-width')).toBe('')
  })
})

import { render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../domain/defaults'
import { AppearanceSection } from '../features/settings/sections/AppearanceSection'
import {
  __forgetRoundedFont,
  hasRoundedFont,
  offeredEditorFonts,
  ROUNDED_FONTS,
} from './roundedFont'

/**
 * A canvas where text is as wide as the font it comes out in: each installed font, and each of
 * the fallbacks, has a width of its own. A font that isn't installed falls back to the next.
 */
function stubFonts(installed: string[]) {
  const widths: Record<string, number> = { monospace: 10, serif: 8 }
  installed.forEach((f, i) => (widths[f] = 6 + i / 2))
  const measured = vi.fn((font: string) => {
    const families = font.replace(/^\d+px /, '').split(',')
    const used = families.map((f) => f.trim().replace(/^'|'$/g, '')).find((f) => f in widths)
    return used ? widths[used] : 0
  })
  const ctx = {
    font: '',
    measureText(text: string) {
      return { width: measured(this.font) * text.length }
    },
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  )
  return measured
}

afterEach(() => {
  vi.restoreAllMocks()
  __forgetRoundedFont()
})

describe('finding a rounded font', () => {
  it.each(['ui-rounded', 'SF Pro Rounded', 'Nunito'])('finds %s', (font) => {
    stubFonts([font])
    expect(hasRoundedFont()).toBe(true)
  })

  it('finds none where the stack would end in the system font', () => {
    stubFonts(['Segoe UI', 'system-ui'])
    expect(hasRoundedFont()).toBe(false)
  })

  it('measures once', () => {
    const measured = stubFonts([])
    hasRoundedFont()
    const times = measured.mock.calls.length
    hasRoundedFont()
    offeredEditorFonts()
    expect(measured).toHaveBeenCalledTimes(times)
  })

  it('without a canvas, finds none', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    expect(hasRoundedFont()).toBe(false)
  })

  it('looks for the rounded fonts index.css asks for', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
    const stack = /--font-rounded:\s*([^;]+);/.exec(css)?.[1] ?? ''
    const rounded = stack.split(',').map((f) => f.trim().replace(/^'|'$/g, ''))
    const plain = ['Segoe UI', 'system-ui', 'sans-serif']
    expect([...ROUNDED_FONTS.map((f) => f.replace(/^'|'$/g, '')), ...plain]).toEqual(rounded)
  })
})

const fontChoices = () =>
  within(screen.getByRole('radiogroup', { name: 'Editor font' }))
    .getAllByRole('radio')
    .map((r) => r.textContent)

describe('the Rounded editor font in Settings', () => {
  it('is left out where it would only be the system font (Chrome, Edge, Firefox)', () => {
    stubFonts([])
    render(<AppearanceSection settings={DEFAULT_SETTINGS} update={() => {}} />)
    expect(fontChoices()).toEqual(['Monospace', 'Sans', 'Serif'])
    expect(screen.getByText(/read nicer for prose/)).toHaveTextContent('sans and serif read')
  })

  it('is offered where a rounded font shows it (Safari)', () => {
    stubFonts(['ui-rounded'])
    render(<AppearanceSection settings={DEFAULT_SETTINGS} update={() => {}} />)
    expect(fontChoices()).toEqual(['Monospace', 'Sans', 'Serif', 'Rounded'])
  })

  it('still shows while it’s the one chosen, so it can be changed', () => {
    stubFonts([])
    render(
      <AppearanceSection
        settings={{ ...DEFAULT_SETTINGS, editorFont: 'rounded' }}
        update={() => {}}
      />,
    )
    expect(screen.getByRole('radio', { name: 'Rounded' })).toBeChecked()
  })
})

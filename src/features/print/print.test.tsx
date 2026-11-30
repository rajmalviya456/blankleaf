import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import type { Note } from '../../domain/types'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { phoneStore } from '../phone/phoneStore'
import { loadPrintView } from './browserPrint'
import { printStore } from './printStore'

let media: ReturnType<typeof stubMedia> | undefined
const print = vi.fn()
beforeEach(() => {
  print.mockReset()
  window.print = print
  document.title = 'Blankleaf'
})
afterEach(() => {
  media?.restore()
  act(() => printStore.getState().close())
  act(() => void window.dispatchEvent(new Event('afterprint')))
  phoneStore.setState({ stack: [] })
})
const root = () => document.getElementById('print-root')!

function setup(content: string, markdown = false, note: Partial<Note> = {}) {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({
    title: 'Trip plan',
    content,
    mode: markdown ? 'markdown' : 'plain',
    ...note,
  })
  render(<App />)
  return { store, s, id }
}

/** The app's own Print, up to the moment it opens the print dialog. */
async function printed(id: string) {
  act(() => printStore.getState().open(id))
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
}

describe('print / save as PDF', () => {
  it('prints Markdown formatted, named after the note', async () => {
    const { id } = setup('# Heading\n\n- [x] done', true)
    act(() => printStore.getState().open(id))
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
    expect(within(root()).getByRole('heading', { level: 1, name: 'Heading' })).toBeInTheDocument()
    expect(document.title).toBe('Trip plan')
  })

  it('prints plain text exactly as written, with its title', async () => {
    const { id } = setup('line one\n  indented')
    act(() => printStore.getState().open(id))
    await waitFor(() => expect(print).toHaveBeenCalled())
    expect(within(root()).getByRole('heading', { name: 'Trip plan' })).toBeInTheDocument()
    expect(root().querySelector('pre')!.textContent).toBe('line one\n  indented')
  })

  it('cleans up after printing', async () => {
    const { id } = setup('text')
    act(() => printStore.getState().open(id))
    await waitFor(() => expect(print).toHaveBeenCalled())
    act(() => void window.dispatchEvent(new Event('afterprint')))
    expect(document.getElementById('print-root')).toBeNull()
    expect(document.title).toBe('Blankleaf')
    expect(printStore.getState().noteId).toBeNull()
  })

  it('is a palette command on Ctrl/Cmd+P', () => {
    const { store, id } = setup('text')
    const cmd = COMMANDS.find((c) => c.id === 'note.print')!
    expect(cmd.title).toBe('Print or save as PDF…')
    expect(cmd.shortcuts).toEqual([{ code: 'KeyP', mod: true }])
    act(() => cmd.run({ store }))
    expect(printStore.getState().noteId).toBe(id)
  })

  it('is on the laptop toolbar', async () => {
    const { id } = setup('text')
    await userEvent.click(await screen.findByRole('button', { name: 'Print or save as PDF…' }))
    expect(printStore.getState().noteId).toBe(id)
  })

  it('is in the phone note menu', async () => {
    media = stubMedia({ phone: true, touch: true })
    const { id } = setup('text')
    act(() => phoneStore.getState().open('menu'))
    const menu = await screen.findByRole('dialog', { name: 'Note menu' })
    await userEvent.click(within(menu).getByRole('button', { name: 'Print or save as PDF…' }))
    await waitFor(() => expect(printStore.getState().noteId).toBe(id))
  })
})

describe('the printed title', () => {
  it('isn’t printed for an untitled note: its first line, cut short, would only repeat it', async () => {
    const text = 'A first line that runs on well past forty characters\nand a second'
    const { id } = setup(text, false, { title: null })
    await printed(id)
    expect(within(root()).queryByRole('heading')).toBeNull()
    expect(root().querySelector('pre')!.textContent).toBe(text)
  })

  it('isn’t printed when the app made it from the first line (a copy’s)', async () => {
    const { id } = setup('line one\nline two', false, {
      title: 'line one (copy)',
      titleFromText: true,
    })
    await printed(id)
    expect(within(root()).queryByRole('heading')).toBeNull()
  })

  it('is printed whole above a Markdown note, when the person typed it', async () => {
    const { id } = setup('- [ ] passport\n- [ ] tickets', true)
    await printed(id)
    expect(within(root()).getByRole('heading', { level: 1, name: 'Trip plan' })).toBeInTheDocument()
  })

  it('is printed once when the note starts with it', async () => {
    const { id } = setup('# Trip plan\n\nDay one', true)
    await printed(id)
    expect(within(root()).getAllByRole('heading', { name: 'Trip plan' })).toHaveLength(1)
  })
})

describe('what goes on paper', () => {
  it('waits for pictures to load before printing, so none prints blank', async () => {
    const { id } = setup(
      '![Map](https://example.com/map.png)\n\n![Route](https://example.com/r.png)',
      true,
    )
    act(() => printStore.getState().open(id))
    const map = await within(document.body).findByRole('img', { name: 'Map' })
    const route = within(root()).getByRole('img', { name: 'Route' })
    // Many frames on, still waiting for them.
    await new Promise((r) => setTimeout(r, 150))
    expect(print).not.toHaveBeenCalled()
    act(() => void fireEvent.load(map))
    await new Promise((r) => setTimeout(r, 150))
    expect(print).not.toHaveBeenCalled()
    // One that can't load doesn't hold printing up.
    act(() => void fireEvent.error(route))
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
  })

  it('measures each formula before printing, so one wider than the page can be fitted to it', async () => {
    // A formula 900px wide; everything else as jsdom lays it out.
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('katex-display')
        ? ({ width: 900 } as DOMRect)
        : rect.call(this)
    })
    const { id } = setup('$$\nx + y\n$$', true)
    let width = ''
    onTestFinished(() => {
      vi.restoreAllMocks()
    })
    print.mockImplementation(() => {
      width =
        root()
          .querySelector<HTMLElement>('.katex-display')
          ?.style.getPropertyValue('--formula-width') ?? ''
    })
    await printed(id)
    expect(Number(width)).toBeGreaterThan(0)
  })

  it('prints links to notes as their titles, with no brackets and nothing to follow', async () => {
    const { id } = setup('See [[Packing list]] first.', true)
    await printed(id)
    expect(root().textContent).toContain('See Packing list first.')
    expect(root().textContent).not.toContain('[[')
    expect(within(root()).queryByRole('link')).toBeNull()
  })
})

describe('the browser’s own Print (its menu, its keys, a phone’s share sheet)', () => {
  const beforePrint = () => act(() => void window.dispatchEvent(new Event('beforeprint')))
  const afterPrint = () => act(() => void window.dispatchEvent(new Event('afterprint')))

  it('puts the whole note on the page as printing starts, and takes it off afterwards', () => {
    const text = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n')
    setup(text)
    beforePrint()
    // At once: the browser prints the page as it is when printing starts.
    expect(root().querySelector('pre')!.textContent).toBe(text)
    expect(document.title).toBe('Trip plan')
    afterPrint()
    expect(document.getElementById('print-root')).toBeNull()
    expect(document.title).toBe('Blankleaf')
    // The browser is printing already: no second dialog.
    expect(print).not.toHaveBeenCalled()
  })

  it('draws a Markdown note as the app’s Print does, once that code is here', async () => {
    setup('# Heading\n\nSee [[Packing list]] first.', true)
    await loadPrintView()
    beforePrint()
    expect(within(root()).getByRole('heading', { level: 1, name: 'Heading' })).toBeInTheDocument()
    expect(within(root()).getByRole('heading', { level: 1, name: 'Trip plan' })).toBeInTheDocument()
    expect(root().textContent).toContain('See Packing list first.')
    afterPrint()
    expect(document.getElementById('print-root')).toBeNull()
  })

  it('prints nothing of a locked note’s text, and says why', () => {
    const { s, id } = setup('launch code 7741')
    act(() =>
      s().applyLock(id, { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id }, 'L'),
    )
    beforePrint()
    expect(document.getElementById('print-root')).toBeNull()
    // The print styles leave the whole page off paper.
    expect(document.documentElement).toHaveAttribute('data-print-locked')
    expect(toastStore.getState().toasts.at(-1)?.msg).toBe(
      'This note is locked. Remove the lock to print it.',
    )
    afterPrint()
    expect(document.documentElement).not.toHaveAttribute('data-print-locked')
  })

  it('leaves the app’s own Print to its own view', async () => {
    const { id } = setup('text')
    await printed(id)
    beforePrint()
    expect(document.querySelectorAll('#print-root')).toHaveLength(1)
  })

  it('ends with the next tap on phones that never say printing is over', () => {
    setup('text')
    beforePrint()
    expect(root()).toBeInTheDocument()
    act(() => void fireEvent.pointerDown(document.body))
    expect(document.getElementById('print-root')).toBeNull()
  })
})

describe('print styles', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
  /** Selectors in a list, split at its top-level commas (not those inside :is()). */
  const selectors = (list: string) => {
    const out: string[] = []
    let depth = 0
    let from = 0
    for (let i = 0; i < list.length; i++) {
      if (list[i] === '(') depth++
      else if (list[i] === ')') depth--
      else if (list[i] === ',' && depth === 0) {
        out.push(list.slice(from, i))
        from = i + 1
      }
    }
    return [...out, list.slice(from)].map((s) => s.trim().replace(/\s+/g, ' '))
  }
  /** Every rule inside `@media print`, as its selectors and declarations. */
  const rules: { selectors: string[]; body: string }[] = []
  for (let at = css.indexOf('@media print'); at >= 0; at = css.indexOf('@media print', at + 1)) {
    const open = css.indexOf('{', at)
    let depth = 0
    let end = open
    for (; end < css.length; end++) {
      if (css[end] === '{') depth++
      else if (css[end] === '}' && --depth === 0) break
    }
    const inner = css.slice(open + 1, end).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const m of inner.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      rules.push({ selectors: selectors(m[1]), body: m[2] })
  }
  /** All that print rules declare for `selector`. */
  const printed = (selector: string) =>
    rules
      .filter((r) => r.selectors.includes(selector))
      .map((r) => r.body)
      .join('\n')

  it('let the page grow to fit, rather than print one screenful', () => {
    for (const el of ['html', 'body', '#root'])
      expect(printed(el), el).toMatch(/height:\s*auto;[\s\S]*overflow:\s*visible;/)
  })

  it('leave the app’s bars and panels off paper, print view or not', () => {
    const hidden = rules.find((r) => r.selectors.some((s) => s.includes("[role='toolbar']")))
    expect(hidden?.body).toMatch(/display:\s*none\s*!important/)
    for (const part of ['header', 'nav', 'aside', 'footer', '[data-toaster]'])
      expect(hidden!.selectors.join(','), part).toContain(part)
  })

  it('leave the whole page off paper while a locked note is open', () => {
    expect(printed(':root[data-print-locked] body > *')).toMatch(/display:\s*none\s*!important/)
  })

  it('print Markdown at the size the print view sets, not the screen’s text size', () => {
    expect(printed('#print-root .md-preview')).toMatch(/font-size:\s*inherit;/)
  })

  it('wrap a long link or word in Markdown, as plain text does', () => {
    expect(printed('.md-preview')).toMatch(/overflow-wrap:\s*anywhere;/)
    expect(printed('.md-preview .md-table')).toMatch(/overflow:\s*visible;/)
  })

  it('shrink a formula wider than the page to fit it, rather than cut it off', () => {
    expect(printed('.md-preview .katex-display')).toMatch(/overflow:\s*visible;/)
    expect(printed('.md-preview .katex-display')).toMatch(/container-type:\s*inline-size;/)
    expect(printed('.md-preview .katex-display math')).toMatch(
      /font-size:\s*min\(1em,\s*100cqi \/ var\(--formula-width\)\);/,
    )
  })

  it('leave what the screen says about formulas and diagrams off paper', () => {
    for (const note of ['.md-math-error', '.md-diagram-error'])
      expect(printed(note), note).toMatch(/display:\s*none;/)
  })
})

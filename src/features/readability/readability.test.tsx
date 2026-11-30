import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import { readability } from '../../domain/readability'
import { contrast } from '../../lib/color'
import { WORD_COUNT_LIMIT } from '../../lib/textStats'
import { createAppStore, initStore } from '../../store/store'
import { phoneStore } from '../phone/phoneStore'
import { readabilityStore } from './readabilityStore'
import { loadScorer, SCORE_LIMIT, scorer } from './scorer'

// The real scoring, watched: a note too long to score mustn't be scored at all.
vi.mock('../../domain/readability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../domain/readability')>()
  return { ...actual, readability: vi.fn(actual.readability) }
})
// Its download, watched too, so one can fail.
vi.mock('./scorer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scorer')>()
  return { ...actual, scorer: vi.fn(actual.scorer), loadScorer: vi.fn(actual.loadScorer) }
})

afterEach(() => act(() => readabilityStore.getState().close()))

const LONG =
  'This sentence keeps going and going with many more words than anyone would ever want to read in one breath before stopping for a rest at last.'

function setup(content = `Short one. ${LONG} The end.`) {
  const store = initStore(createAppStore())
  const id = store.getState().newNote({ content })
  render(<App />)
  return { store, id, user: userEvent.setup() }
}

describe('Readability panel', () => {
  it('opens from the palette with the grade, counts and long sentences', async () => {
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent(/Grade \d/)
    expect(panel).toHaveTextContent('3 sentences')
    expect(panel).toHaveTextContent('1 long sentence')
  })

  it('says the grade once it opens, leaving focus in the note', async () => {
    const { store } = setup()
    const text = document.querySelector<HTMLElement>('.cm-content')!
    act(() => text.focus())
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    const status = within(panel).getByRole('status')
    await waitFor(() => expect(status).toHaveTextContent(/^Readability: Grade \d+ · \w/))
    expect(text).toHaveFocus()
    // Said once: a grade changing as you write isn't read out, nor left there out of date.
    const grade = status.textContent
    act(() => store.getState().updateContent(store.getState().session.activeTabId!, 'Go.'))
    await waitFor(() => expect(panel).not.toHaveTextContent(grade!.replace('Readability: ', '')))
    expect(status).toBeEmptyDOMElement()
  })

  it('shows no English grade for text in another language, but still counts it', async () => {
    const { store } = setup('La casa es muy bonita. Vamos a la playa mañana por la tarde.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent('Grade: English text only')
    expect(panel).not.toHaveTextContent('Reading ease')
    expect(panel).toHaveTextContent('2 sentences')
  })

  it('highlights long sentences in the note when asked', async () => {
    const { store, user } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(document.querySelector('.np-long-sentence')).toBeNull()
    await user.click(within(panel).getByRole('switch', { name: 'Highlight long sentences' }))
    await waitFor(() => expect(document.querySelector('.np-long-sentence')?.textContent).toBe(LONG))
    await user.click(within(panel).getByRole('button', { name: 'Close readability' }))
    await waitFor(() => expect(document.querySelector('.np-long-sentence')).toBeNull())
  })

  // As the format chip's Close does: gone with the focus on it, focus goes back to the note.
  it('closes from the keyboard with the cursor back in the note', async () => {
    const { store, user } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    act(() => within(panel).getByRole('button', { name: 'Close readability' }).focus())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(panel).not.toBeInTheDocument())
    expect(document.querySelector('.cm-content')).toHaveFocus()
  })

  it('the highlight switch has an edge (3:1), so it shows when off', async () => {
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(within(panel).getByRole('switch', { name: 'Highlight long sentences' })).toHaveClass(
      'border',
      'border-border-field',
    )
  })

  it('lists overused words', async () => {
    const { store } = setup('Really good. Really fast. Really simple. Really done.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(within(panel).getByText('really ×4')).toBeInTheDocument()
  })

  it('updates as you write', async () => {
    const { store, id } = setup('One.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent('1 sentence')
    act(() => store.getState().updateContent(id, 'One. Two.'))
    await waitFor(() => expect(panel).toHaveTextContent('2 sentences'))
  })

  it('says “1 word a sentence”, not “1 words”', async () => {
    const { store } = setup('One. Two.')
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent('2 words · 2 sentences · 1 word a sentence')
  })

  it('counts the words the status bar counts', async () => {
    const { store } = setup(
      '# Title\n\n- first item\n- [x] done\n\n1. one\n2. two\n\n> A quote\n\n| a | b |\n|---|---|\n\n今日は晴れです。',
    )
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    /** The number before "words" in the first piece of text that starts with one. */
    const counted = (el: HTMLElement) =>
      Number(
        within(el)
          .getByText(/^[\d,]+ words?\b/)
          .textContent!.split(' ')[0]
          .replace(/,/g, ''),
      )
    const bar = screen.getByRole('group', { name: 'Position and counts' })
    // Ten in Latin letters, and the Japanese sentence's words.
    expect(counted(bar)).toBeGreaterThan(10)
    expect(counted(panel)).toBe(counted(bar))
  })
})

describe('Readability panel when its scoring can’t download', () => {
  afterEach(() => vi.mocked(scorer).mockReset())

  it('says so, and opened again it tries again', async () => {
    // Offline, before the scoring was saved for offline use.
    vi.mocked(scorer).mockReturnValue(undefined)
    vi.mocked(loadScorer).mockClear().mockRejectedValueOnce(new Error('offline'))
    const { store } = setup('One. Two.')
    const open = () => act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    open()
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(within(panel).getByRole('alert')).toHaveTextContent(
      'Couldn’t load Readability — check your connection.',
    )
    expect(within(panel).getByRole('button', { name: 'Close readability' })).toBeInTheDocument()
    await userEvent.setup().click(within(panel).getByRole('button', { name: 'Close readability' }))
    open()
    const again = await screen.findByRole('region', { name: 'Readability' })
    await waitFor(() => expect(again).toHaveTextContent('2 sentences'))
    expect(loadScorer).toHaveBeenCalledTimes(2)
  })
})

describe('Readability panel on a note too long to score', () => {
  // Scoring a note this long after each pause in typing would hold the typing up (its words are
  // still counted in the status bar: counting is quicker).
  const long = ('word '.repeat(9) + 'word\n').repeat(38_000)

  it('says so, and doesn’t score it', async () => {
    expect(long.length).toBeGreaterThan(SCORE_LIMIT)
    expect(long.length).toBeLessThan(WORD_COUNT_LIMIT)
    const { store } = setup(long)
    vi.mocked(readability).mockClear()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(panel).toHaveTextContent('This note is too long to score.')
    expect(panel).toHaveTextContent('Readability works on notes of up to 1,000,000 characters.')
    expect(within(panel).queryByRole('switch')).toBeNull()
    expect(within(panel).getByRole('button', { name: 'Close readability' })).toBeInTheDocument()
    expect(readability).not.toHaveBeenCalled()
  })

  it('stops marking long sentences once the note grows past the limit', async () => {
    const { store, id, user } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    await user.click(within(panel).getByRole('switch', { name: 'Highlight long sentences' }))
    await waitFor(() => expect(document.querySelector('.np-long-sentence')).not.toBeNull())
    vi.mocked(readability).mockClear()
    act(() => store.getState().updateContent(id, `${LONG}\n${long}`))
    await waitFor(() => expect(panel).toHaveTextContent('This note is too long to score.'))
    expect(document.querySelector('.np-long-sentence')).toBeNull()
    await new Promise((r) => setTimeout(r, 400))
    expect(document.querySelector('.np-long-sentence')).toBeNull()
    expect(readability).not.toHaveBeenCalled()
  })
})

// WCAG 1.4.11: the mark on a long sentence stands out 3:1 from the note around it, in either
// theme, not only as a faint tint; and it keeps a mark in forced colours (Windows high contrast),
// which drops tints. The tests leave the stylesheet out, so it's read as text.
describe('the long-sentence mark', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
  const block = (selector: string, from = 0) => {
    const start = css.indexOf(`${selector} {`, from)
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start))
  }
  /** #rrggbb or #rrggbbaa tokens of a theme block, a var(--chosen, #hex) one as its #hex. */
  const tokens = (selector: string) => {
    const start = css.indexOf(`${selector} {`)
    const body = css.slice(start, css.indexOf('\n}', start))
    return Object.fromEntries(
      [...body.matchAll(/--([\w-]+):\s*(?:var\(--[\w-]+,\s*)?(#[0-9a-f]{6,8})\)?\s*;/gi)].map(
        (m) => [m[1], m[2]],
      ),
    )
  }
  /** `top` (#rrggbb, or #rrggbbaa) at `alpha` (times its own) over the solid `base`. */
  const over = (top: string, base: string, alpha = 1) => {
    const a = alpha * (top.length > 7 ? parseInt(top.slice(7, 9), 16) / 255 : 1)
    const channel = (i: number) =>
      Math.round(
        parseInt(top.slice(i, i + 2), 16) * a + parseInt(base.slice(i, i + 2), 16) * (1 - a),
      )
        .toString(16)
        .padStart(2, '0')
    return `#${channel(1)}${channel(3)}${channel(5)}`
  }

  it.each([
    ['light', ':root'],
    ['dark', ":root[data-theme='dark']"],
  ])('stands out (3:1) wherever it’s drawn, in the %s theme', (_, selector) => {
    const t = { ...tokens(':root'), ...tokens(selector) }
    const rule = block('.np-long-sentence')
    // A line under the sentence, in a colour token.
    const line = /border-bottom:\s*\d+(?:\.\d+)?px solid var\(--([\w-]+)\)/.exec(rule)?.[1]
    expect(line, rule).toBeDefined()
    const tint = /color-mix\(in srgb, var\(--([\w-]+)\) (\d+)%, transparent\)/.exec(rule)
    const tinted = (base: string) => (tint ? over(t[tint[1]], base, Number(tint[2]) / 100) : base)
    // The note, the line with the cursor, and selected text: each with the sentence's tint.
    const behind = [t.bg, over(t['accent-soft'], t.bg), over(t.selection, t.bg)]
    const low = behind
      .flatMap((b) => [b, tinted(b)])
      .map((b) => ({ b, ratio: contrast(t[line!], b) }))
      .filter((r) => r.ratio < 3)
    expect(low).toEqual([])
  })

  it('keeps a mark in a system colour in forced colours', () => {
    const forced = css.indexOf('@media (forced-colors: active) {')
    expect(block('.np-long-sentence', forced)).toMatch(
      /\b(?:border-bottom|text-decoration|outline)[\w-]*:[^;]*\b(?:Mark|Highlight|CanvasText)\b/,
    )
  })
})

describe('Readability panel on phones', () => {
  let media: ReturnType<typeof stubMedia>
  beforeEach(async () => {
    // The last test's unmount steps back over its history entries two of jsdom's tasks later:
    // let that land, then start on an entry of no sheet's, as a fresh page load does.
    await new Promise((r) => setImmediate(r))
    await new Promise((r) => setImmediate(r))
    history.replaceState(null, '')
    phoneStore.setState({ stack: [] })
  })
  afterEach(() => media.restore())
  async function openOnPhone() {
    media = stubMedia({ phone: true })
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    return screen.findByRole('region', { name: 'Readability' })
  }

  it('Close and the highlight switch are big enough to tap', async () => {
    const panel = await openOnPhone()
    expect(within(panel).getByRole('button', { name: 'Close readability' })).toHaveClass(
      'max-sm:size-11',
    )
    // 28px tall, and 8px more above and below that still hit it: 44px.
    expect(within(panel).getByRole('switch', { name: 'Highlight long sentences' })).toHaveClass(
      'max-sm:h-7',
      'max-sm:before:absolute',
      'max-sm:before:-inset-y-2',
    )
  })

  it('sits under the note instead of over it, so it never covers the line being typed', async () => {
    const panel = await openOnPhone()
    const editor = document.querySelector<HTMLElement>('.cm-editor')!
    // In the note's column, after the editor: the editor ends where the panel starts.
    expect(panel).toHaveClass('max-sm:static', 'max-sm:shrink-0')
    expect(panel.parentElement).toHaveClass('flex-col')
    expect(panel.parentElement).toContainElement(editor)
    expect(editor.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // And never more than half of it, however much it has to say.
    expect(panel).toHaveClass('max-sm:max-h-[50%]', 'max-sm:overflow-y-auto')
  })

  it('opened from the Note menu, Back closes it, not the app', async () => {
    media = stubMedia({ phone: true })
    setup()
    // The app's own page, with another before it that Back must not reach.
    history.pushState({ page: 'notes' }, '')
    const start = history.length
    const user = userEvent.setup()
    act(() => phoneStore.getState().open('menu'))
    const menu = await screen.findByRole('dialog', { name: 'Note menu' })
    await user.click(within(menu).getByRole('button', { name: 'Readability…' }))
    const panel = await screen.findByRole('region', { name: 'Readability' })
    expect(phoneStore.getState().stack).toHaveLength(1)
    expect(history.length).toBe(start + 1)
    await act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(readabilityStore.getState().noteId).toBeNull()
    expect(panel).not.toBeInTheDocument()
    expect(phoneStore.getState().stack).toEqual([])
    expect(history.state).toEqual({ page: 'notes' })
  })

  it('left open in the laptop layout, Back closes it once the phone layout is back', async () => {
    media = stubMedia({ phone: false })
    const { store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.readability')!.run({ store }))
    await screen.findByRole('region', { name: 'Readability' })
    history.pushState({ page: 'notes' }, '')
    media.set({ phone: true })
    expect(await screen.findByRole('region', { name: 'Readability' })).toBeInTheDocument()
    await act(async () => {
      const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }))
      history.back()
      await popped
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(readabilityStore.getState().noteId).toBeNull()
    expect(history.state).toEqual({ page: 'notes' })
  })
})

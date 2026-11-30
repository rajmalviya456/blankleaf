import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import { editorFontStack } from '../../domain/defaults'
import { contrast } from '../../lib/color'
import { createAppStore, initStore } from '../../store/store'
import { compareStore } from './compareStore'

let media: ReturnType<typeof stubMedia> | undefined
afterEach(() => {
  media?.restore()
  media = undefined
  act(() => compareStore.getState().close())
})

function setup() {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const draft = s().newNote({ title: 'Draft', content: 'one\ntwo\nthree\n' })
  const id = s().newNote({ title: 'Final', content: 'one\n2\nthree\nfour\n' })
  render(<App />)
  /** Another note, made once the app is on screen. */
  const add = (title: string, content: string) => {
    let made = ''
    act(() => {
      made = s().newNote({ title, content })
    })
    return made
  }
  return { store, s, id, draft, add, user: userEvent.setup() }
}

/** Final compared with what it was before: "two" became "2", and "four" was added. */
async function compareWithEarlier(id: string, label = 'Earlier') {
  act(() => compareStore.getState().open(id, { label, text: 'one\ntwo\nthree\n' }))
  const dialog = await screen.findByRole('dialog', { name: 'Compare' })
  await within(dialog).findByText('2 changes')
  return dialog
}

const LOCKED = { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: 'o' } as const

describe('Compare', () => {
  it('shows an earlier text beside the note, with the changes marked', async () => {
    const { id } = setup()
    act(() =>
      compareStore.getState().open(id, { label: 'Version from 10:02', text: 'one\ntwo\nthree\n' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Compare' })
    expect(within(dialog).getByText('Version from 10:02')).toBeInTheDocument()
    expect(within(dialog).getByText('Final (now)')).toBeInTheDocument()
    expect(await within(dialog).findByText('2 changes')).toBeInTheDocument()
    expect(dialog.querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0)
  })

  it('says so when there are no differences', async () => {
    const { id } = setup()
    act(() => compareStore.getState().open(id, { label: 'Copy', text: 'one\n2\nthree\nfour\n' }))
    expect(await screen.findByText('No differences')).toBeInTheDocument()
  })

  it('compares with another note picked from a list', async () => {
    const { user, store } = setup()
    act(() => COMMANDS.find((c) => c.id === 'note.compare')!.run({ store }))
    const dialog = await screen.findByRole('dialog', { name: 'Compare' })
    await user.click(within(dialog).getByRole('button', { name: 'Draft' }))
    expect(await within(dialog).findByText('2 changes')).toBeInTheDocument()
  })

  it('uses one combined view on a phone', async () => {
    media = stubMedia({ phone: true })
    const { id } = setup()
    act(() => compareStore.getState().open(id, { label: 'Earlier', text: 'one\ntwo\nthree\n' }))
    const dialog = await screen.findByRole('dialog', { name: 'Compare' })
    await within(dialog).findByText('2 changes')
    expect(dialog.querySelectorAll('.cm-editor')).toHaveLength(1)
    expect(dialog.querySelector('.cm-deletedChunk')).not.toBeNull()
  })

  it('shows both texts in the note’s font, like the editor', async () => {
    const { s, id } = setup()
    act(() => s().setNoteFont(id, 'serif'))
    act(() => compareStore.getState().open(id, { label: 'Earlier', text: 'one\ntwo\nthree\n' }))
    const dialog = await screen.findByRole('dialog', { name: 'Compare' })
    await within(dialog).findByText('2 changes')
    const editor = dialog.querySelector('.cm-editor')!
    const font = editor.closest<HTMLElement>('[style*="--editor-font:"]')
    expect(font?.style.getPropertyValue('--editor-font')).toBe(editorFontStack('serif'))
  })

  // Past about 16,000 characters the diff used to give up and mark everything from the first edit
  // to the last as one change.
  it('finds each of a long note’s scattered edits, not one change from the first to the last', async () => {
    const { add } = setup()
    const lines = Array.from(
      { length: 400 },
      (_, i) => `Line ${i + 1} of a long note, written in plain words.`,
    )
    const before = lines.join('\n')
    const edits = [20, 90, 160, 230, 300, 370]
    const edited = lines.map((l, i) => (edits.includes(i) ? l.replace('words', 'WORDS') : l))
    expect(before.length).toBeGreaterThan(16_000)
    const id = add('Long', edited.join('\n'))
    act(() => compareStore.getState().open(id, { label: 'Earlier', text: before }))
    const dialog = await screen.findByRole('dialog', { name: 'Compare' })
    expect(await within(dialog).findByText('6 changes')).toBeInTheDocument()
  })

  describe('marks a change by its shape, not only its colour', () => {
    it('on a phone: − beside removed lines, + beside new ones, removed words struck through and added ones underlined', async () => {
      media = stubMedia({ phone: true })
      const { id } = setup()
      const dialog = await compareWithEarlier(id)
      expect(dialog.querySelector('.cm-deletedLineGutter')).toHaveTextContent('−')
      const added = [...dialog.querySelectorAll('.cm-changedLineGutter')].map((g) => g.textContent)
      expect(added).toEqual(['+', '+'])
      const removed = dialog.querySelector('.cm-deletedChunk .cm-deletedText')!
      expect(removed).toHaveTextContent('two')
      expect(getComputedStyle(removed).textDecorationLine).toContain('line-through')
      const put = dialog.querySelector('.cm-content .cm-changedText')!
      expect(put).toHaveTextContent('2')
      expect(getComputedStyle(put).textDecorationLine).toContain('underline')
    })

    it('side by side: − beside the earlier lines, + beside the new ones, and the same lines through and under words', async () => {
      const { id } = setup()
      const dialog = await compareWithEarlier(id)
      const [earlier, now] = dialog.querySelectorAll('.cm-editor')
      const signs = (side: Element) =>
        [...side.querySelectorAll('.cm-changedLineGutter')].map((g) => g.textContent)
      expect(signs(earlier)).toEqual(['−'])
      expect(signs(now)).toEqual(['+', '+'])
      const removed = earlier.querySelector('.cm-changedText')!
      expect(getComputedStyle(removed).textDecorationLine).toContain('line-through')
      const put = now.querySelector('.cm-changedText')!
      expect(getComputedStyle(put).textDecorationLine).toContain('underline')
    })
  })

  // WCAG 1.4.11: a bar, line or sign that marks a change stands out 3:1 from what's behind it,
  // in either theme. The tests leave the stylesheet out, so its colour tokens are put in here.
  describe.each(['light', 'dark'] as const)('in the %s theme', (theme) => {
    const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
    const block = (selector: string) => {
      const start = css.indexOf(`${selector} {`)
      return css.slice(start, css.indexOf('\n}', start) + 2)
    }
    let tokens: HTMLStyleElement
    beforeEach(() => {
      tokens = document.createElement('style')
      tokens.textContent = block(':root') + block(":root[data-theme='dark']")
      document.head.append(tokens)
    })
    afterEach(() => tokens.remove())

    /** #rrggbb of a computed colour, painted over `base` (#rrggbb) when it's see-through. */
    const solid = (colour: string, base: string) => {
      const [r, g, b, a = 1] = colour.match(/[\d.]+/g)!.map(Number)
      const over = (c: number, i: number) =>
        Math.round(c * a + parseInt(base.slice(1 + 2 * i, 3 + 2 * i), 16) * (1 - a))
      return `#${[r, g, b].map((c, i) => over(c, i).toString(16).padStart(2, '0')).join('')}`
    }

    /** What a mark is drawn in: a fill, a gradient, a line through or under it, an edge, a sign. */
    const drawnIn = (el: Element) => {
      const s = getComputedStyle(el)
      return [
        ...(/^rgba\(.*, 0\)$|^transparent$/.test(s.backgroundColor) ? [] : [s.backgroundColor]),
        ...(s.backgroundImage.match(/rgba?\([^)]*\)/g) ?? []),
        ...(s.textDecorationLine === 'none' ? [] : [s.textDecorationColor]),
        ...(parseFloat(s.borderLeftWidth) > 0 && s.borderLeftStyle !== 'none'
          ? [s.borderLeftColor]
          : []),
        ...(el.closest('.cm-gutter') && el.textContent ? [s.color] : []),
      ]
    }

    it.each([
      ['side by side', false],
      ['on a phone', true],
    ] as const)('%s, every mark of a change stands out (3:1) from the page', async (_, phone) => {
      if (phone) media = stubMedia({ phone: true })
      const { s, id } = setup()
      act(() => s().updateSettings({ theme }))
      const dialog = await compareWithEarlier(id)
      const page = solid(
        getComputedStyle(dialog.querySelector('.cm-editor')!).backgroundColor,
        '#000000',
      )
      const marks = dialog.querySelectorAll(
        '.cm-changedLineGutter, .cm-deletedLineGutter, .cm-changedText, .cm-deletedText',
      )
      expect(marks.length).toBeGreaterThan(3)
      const low = [...marks].flatMap((mark) => {
        const colours = drawnIn(mark)
        expect(colours, mark.className).not.toEqual([])
        // On the page, or on the faint tint of a changed line or block of removed lines.
        const line = mark.closest('.cm-changedLine, .cm-deletedChunk')
        const behind = [
          page,
          ...(line ? [solid(getComputedStyle(line).backgroundColor, page)] : []),
        ]
        return colours.flatMap((c) =>
          behind.map((b) => ({ mark: mark.className, c, b, ratio: contrast(solid(c, b), b) })),
        )
      })
      expect(low.filter((r) => r.ratio < 3)).toEqual([])
    })
  })

  // Forced colours (Windows high contrast) drop fills, tints and gradients: a change keeps a mark
  // drawn in a system colour.
  it('keeps a mark on changed words and removed lines in forced colours', async () => {
    const { id } = setup()
    await compareWithEarlier(id)
    const forced = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter(
        (r): r is CSSMediaRule =>
          r instanceof CSSMediaRule && r.media.mediaText.includes('forced-colors: active'),
      )
      .flatMap((m) => [...m.cssRules])
      .filter((r): r is CSSStyleRule => r instanceof CSSStyleRule)
    const system = /\b(Highlight|LinkText|Mark|CanvasText)\b/i
    const marked = (part: string) =>
      forced.filter((r) => r.selectorText.includes(part) && system.test(r.style.cssText))
    expect(marked('.cm-changedText')).not.toEqual([])
    expect(marked('.cm-deletedText')).not.toEqual([])
    expect(marked('.cm-deletedChunk')).not.toEqual([])
  })

  describe('from the keyboard', () => {
    it('Tab reaches each side, named for what it shows, so it can be read and scrolled', async () => {
      const { id, user } = setup()
      const dialog = await compareWithEarlier(id, 'Version from 10:02')
      const earlier = within(dialog).getByRole('textbox', { name: 'Version from 10:02' })
      const now = within(dialog).getByRole('textbox', { name: 'Final (now)' })
      const reached: Element[] = []
      for (let i = 0; i < 6; i++) {
        await user.tab()
        reached.push(document.activeElement!)
      }
      expect(reached).toContain(earlier)
      expect(reached.indexOf(now)).toBeGreaterThan(reached.indexOf(earlier))
    })

    it('on a phone, Tab reaches the combined view, named for both texts', async () => {
      media = stubMedia({ phone: true })
      const { id, user } = setup()
      const dialog = await compareWithEarlier(id)
      const both = within(dialog).getByRole('textbox', {
        name: 'Final (now), compared with Earlier',
      })
      const reached: Element[] = []
      for (let i = 0; i < 5; i++) {
        await user.tab()
        reached.push(document.activeElement!)
      }
      expect(reached).toContain(both)
    })

    it('an “unchanged lines” bar is a button: Enter or Space shows the lines', async () => {
      const { add, user } = setup()
      const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)
      const now = lines.map((l, i) => (i === 14 ? 'line fifteen' : l))
      const id = add('Long', now.join('\n'))
      act(() => compareStore.getState().open(id, { label: 'Earlier', text: lines.join('\n') }))
      const dialog = await screen.findByRole('dialog', { name: 'Compare' })
      await within(dialog).findByText('1 change')
      // One on each side, for lines 1 to 11.
      const bars = await within(dialog).findAllByRole('button', { name: 'Show 11 unchanged lines' })
      expect(bars).toHaveLength(2)
      expect(bars[0]).toHaveAttribute('tabindex', '0')
      act(() => bars[0].focus())
      await user.keyboard('{Enter}')
      expect(within(dialog).queryByRole('button', { name: 'Show 11 unchanged lines' })).toBeNull()
      expect(within(dialog).getAllByText('line 1')).toHaveLength(2)
      expect(within(dialog).getByRole('textbox', { name: 'Earlier' })).toHaveFocus()

      const rest = within(dialog).getAllByRole('button', { name: 'Show 12 unchanged lines' })
      act(() => rest[1].focus())
      await user.keyboard(' ')
      expect(within(dialog).queryByRole('button', { name: /unchanged lines/ })).toBeNull()
      expect(within(dialog).getAllByText('line 30')).toHaveLength(2)
    })

    it('steps from change to change, with the buttons or Alt+↓ and Alt+↑, and says which it’s on', async () => {
      const { id, user } = setup()
      const dialog = await compareWithEarlier(id)
      const status = within(dialog).getByRole('status')
      expect(status).toHaveTextContent('2 changes')
      await user.click(within(dialog).getByRole('button', { name: 'Next change' }))
      expect(status).toHaveTextContent('Change 1 of 2')
      await user.click(within(dialog).getByRole('button', { name: 'Next change' }))
      expect(status).toHaveTextContent('Change 2 of 2')
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(status).toHaveTextContent('Change 1 of 2')
      // Round from the first to the last.
      await user.click(within(dialog).getByRole('button', { name: 'Previous change' }))
      expect(status).toHaveTextContent('Change 2 of 2')
      await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
      expect(status).toHaveTextContent('Change 1 of 2')
    })
  })

  // Another window can lock the note, put it in Trash or delete it for good: its text mustn't stay
  // on screen here, and Compare closes (on a phone, Back then closes whatever is under it).
  describe('closes when the note can’t be shown any more', () => {
    it('locked in another window: its text goes', async () => {
      const { s, id } = setup()
      act(() => compareStore.getState().open(id, { label: 'Earlier', text: 'EARLIER TEXT\n' }))
      const dialog = await screen.findByRole('dialog', { name: 'Compare' })
      expect(dialog).toHaveTextContent('EARLIER TEXT')
      act(() => s().applyRemoteNote({ ...s().notes[id], content: '', locked: LOCKED, rev: 9 }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Compare' })).toBeNull())
      expect(document.body).not.toHaveTextContent('EARLIER TEXT')
      expect(compareStore.getState().noteId).toBeNull()
    })

    it('put in Trash in another window', async () => {
      const { s, id } = setup()
      await compareWithEarlier(id)
      act(() => s().applyRemoteNote({ ...s().notes[id], deletedAt: Date.now(), rev: 9 }))
      await waitFor(() => expect(compareStore.getState().noteId).toBeNull())
      expect(screen.queryByRole('dialog', { name: 'Compare' })).toBeNull()
    })

    it('deleted for good in another window', async () => {
      const { s, id } = setup()
      await compareWithEarlier(id)
      act(() => s().removeRemoteNote(id))
      await waitFor(() => expect(compareStore.getState().noteId).toBeNull())
      expect(screen.queryByRole('dialog', { name: 'Compare' })).toBeNull()
    })

    it('the note it’s compared with is locked in another window', async () => {
      const { s, store, draft, user } = setup()
      act(() => COMMANDS.find((c) => c.id === 'note.compare')!.run({ store }))
      const dialog = await screen.findByRole('dialog', { name: 'Compare' })
      await user.click(within(dialog).getByRole('button', { name: 'Draft' }))
      await within(dialog).findByText('2 changes')
      act(() => s().applyRemoteNote({ ...s().notes[draft], content: '', locked: LOCKED, rev: 9 }))
      await waitFor(() => expect(compareStore.getState().noteId).toBeNull())
      expect(screen.queryByRole('dialog', { name: 'Compare' })).toBeNull()
    })
  })

  describe('picking a note', () => {
    it('says when none matches the search', async () => {
      const { user, store } = setup()
      act(() => COMMANDS.find((c) => c.id === 'note.compare')!.run({ store }))
      const dialog = await screen.findByRole('dialog', { name: 'Compare' })
      await user.type(within(dialog).getByRole('textbox', { name: 'Find a note' }), 'zzz')
      const none = within(dialog).getByText('No notes match “zzz”.')
      // Heard as it appears, without moving focus from the search.
      expect(none.closest('[role="status"]')).not.toBeNull()
      expect(within(dialog).queryByText('No other notes to compare with.')).toBeNull()
    })

    it('says when there’s no other note at all', async () => {
      const store = initStore(createAppStore())
      store.getState().newNote({ title: 'Only', content: 'just this' })
      render(<App />)
      act(() => COMMANDS.find((c) => c.id === 'note.compare')!.run({ store }))
      const dialog = await screen.findByRole('dialog', { name: 'Compare' })
      expect(within(dialog).getByText('No other notes to compare with.')).toBeInTheDocument()
    })

    it('on a phone, the search and each note are 44px tall, like History and Tags', async () => {
      media = stubMedia({ phone: true })
      const { store } = setup()
      act(() => COMMANDS.find((c) => c.id === 'note.compare')!.run({ store }))
      const dialog = await screen.findByRole('dialog', { name: 'Compare' })
      expect(within(dialog).getByRole('textbox', { name: 'Find a note' })).toHaveClass(
        'max-sm:h-11',
      )
      expect(within(dialog).getByRole('button', { name: 'Draft' })).toHaveClass('max-sm:min-h-11')
    })
  })
})

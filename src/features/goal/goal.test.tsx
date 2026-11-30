import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { StatusBar } from '../../app/layout/StatusBar'
import { COMMANDS } from '../../commands/registry'
import { cleanWordGoal } from '../../domain/wordGoal'
import { readingMinutes } from '../../lib/textStats'
import { createAppStore, initStore } from '../../store/store'
import { parseBackup } from '../backup/backup'
import { phoneStore } from '../phone/phoneStore'
import { goalStore } from './goalStore'

let media: ReturnType<typeof stubMedia> | undefined
afterEach(() => {
  media?.restore()
  media = undefined
  act(() => goalStore.getState().close())
  phoneStore.setState({ stack: [] })
})

function setup(content = 'one two three') {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  return { store, s, id: s().newNote({ content }) }
}

describe('reading time', () => {
  it('rounds up at 200 words a minute', () => {
    expect(readingMinutes(0)).toBe(0)
    expect(readingMinutes(1)).toBe(1)
    expect(readingMinutes(200)).toBe(1)
    expect(readingMinutes(201)).toBe(2)
  })

  it('shows in the status bar once there’s text', () => {
    setup('word '.repeat(450))
    render(<StatusBar />)
    expect(screen.getByRole('contentinfo', { name: 'Status bar' })).toHaveTextContent('3 min read')
  })
})

describe('word goals', () => {
  it('accepts only sensible numbers', () => {
    expect(cleanWordGoal(500)).toBe(500)
    for (const bad of [0, -1, 1.5, 2_000_000, '5', null]) expect(cleanWordGoal(bad)).toBeUndefined()
  })

  it('shows progress, and marks the goal when it’s reached', () => {
    const { s, id } = setup()
    act(() => s().setWordGoal(id, 3))
    render(<StatusBar />)
    const goal = screen.getByRole('button', { name: 'Word goal: 3 of 3 words, reached' })
    expect(goal).toHaveTextContent('3 / 3')
  })

  it.each([
    ['laptop', false],
    ['phone', true],
  ])('can be set and removed (%s)', async (_, phone) => {
    media = stubMedia({ phone, touch: phone })
    const { s, id } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => goalStore.getState().open(id))
    let dialog = await screen.findByRole('dialog', { name: 'Word goal' })
    await user.type(within(dialog).getByLabelText('Target words'), '500{Enter}')
    expect(s().notes[id].wordGoal).toBe(500)
    act(() => goalStore.getState().open(id))
    dialog = await screen.findByRole('dialog', { name: 'Word goal' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove goal' }))
    expect(s().notes[id].wordGoal).toBeUndefined()
  })

  it('refuses a bad number', async () => {
    const { s, id } = setup()
    const user = userEvent.setup()
    render(<App />)
    act(() => goalStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Word goal' })
    await user.type(within(dialog).getByLabelText('Target words'), '-5')
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(s().notes[id].wordGoal).toBeUndefined()
  })

  it('says how many words the note has, but not for one too long to count (as the status bar)', async () => {
    const { s, id } = setup('one')
    render(<App />)
    act(() => goalStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Word goal' })
    expect(dialog).toHaveTextContent('This note has 1 word so far.')
    act(() => s().updateContent(id, ('word '.repeat(9) + 'word\n').repeat(42_001)))
    expect(dialog).toHaveTextContent('This note is too long to count its words.')
  })

  it('the target field has an outline that stands out (3:1), not the faint divider colour', async () => {
    const { id } = setup()
    render(<App />)
    act(() => goalStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Word goal' })
    const field = within(dialog).getByLabelText('Target words')
    expect(field).toHaveClass('border-border-field')
    expect(field).not.toHaveClass('border-border')
  })

  it('survives duplicates and backups, and is a palette command', () => {
    const { store, s, id } = setup()
    act(() => s().setWordGoal(id, 42))
    const copy = s().duplicateNote(id)
    expect(s().notes[copy].wordGoal).toBe(42)
    const b = parseBackup(
      JSON.stringify({
        app: 'blankleaf',
        schemaVersion: 1,
        notes: [
          { id: 'a', content: 'x', wordGoal: 9 },
          { id: 'b', content: 'y', wordGoal: 'no' },
        ],
      }),
    )
    expect(b.notes.map((n) => n.wordGoal)).toEqual([9, undefined])
    act(() => COMMANDS.find((c) => c.id === 'note.goal')!.run({ store }))
    expect(goalStore.getState().noteId).toBe(s().session.activeTabId)
  })

  it('the progress says “of 1 word”, and puts thousands separators in', () => {
    const { s, id } = setup('one')
    act(() => s().setWordGoal(id, 1))
    render(<StatusBar />)
    expect(
      screen.getByRole('button', { name: 'Word goal: 1 of 1 word, reached' }),
    ).toBeInTheDocument()
    act(() => s().setWordGoal(id, 1500))
    expect(screen.getByRole('button', { name: 'Word goal: 1 of 1,500 words' })).toHaveTextContent(
      '1 / 1,500',
    )
  })

  it('Back closes it on phones', async () => {
    media = stubMedia({ phone: true, touch: true })
    const { id } = setup()
    render(<App />)
    act(() => goalStore.getState().open(id))
    await screen.findByRole('dialog', { name: 'Word goal' })
    expect(phoneStore.getState().stack).toEqual([{ kind: 'app', id: 'goal' }])
  })
})

// Screen readers hear the goal reached once, as the word that reaches it is typed: not at every
// word after it, nor for a note opened already past it.
describe('reaching a word goal', () => {
  /** The note open in the app, a goal of three words, and the cursor after its text. */
  function writing(content: string) {
    const { s, id } = setup(content)
    act(() => s().setWordGoal(id, 3))
    s().setViewState(id, { anchor: content.length, head: content.length })
    render(<App />)
    return { user: userEvent.setup(), status: screen.getByRole('status', { name: 'Word goal' }) }
  }
  /** Once the status bar has counted `n` words: the count follows typing a moment later. */
  const counted = (n: number) =>
    waitFor(() =>
      expect(screen.getByRole('button', { name: /^Word goal:/ })).toHaveAccessibleName(
        new RegExp(`^Word goal: ${n} of 3 words`),
      ),
    )

  it('is said once, as the third word is typed', async () => {
    const { user, status } = writing('one two')
    expect(status).toHaveTextContent('')
    await user.keyboard(' three')
    await counted(3)
    expect(status).toHaveTextContent('Word goal reached')
    // A fourth word leaves it be: nothing changes in it, so nothing is said again.
    const changes: MutationRecord[] = []
    const watch = new MutationObserver((m) => changes.push(...m))
    watch.observe(status, { subtree: true, childList: true, characterData: true })
    await user.keyboard(' four')
    await counted(4)
    watch.disconnect()
    expect(changes).toEqual([])
    expect(status).toHaveTextContent('Word goal reached')
  })

  it('isn’t said for a note already past it, only once it drops below and reaches it again', async () => {
    const { user, status } = writing('one two three')
    await counted(3)
    expect(status).toHaveTextContent('')
    await user.keyboard(' four')
    await counted(4)
    expect(status).toHaveTextContent('')
    await user.keyboard('{Backspace}'.repeat(11))
    await counted(2)
    expect(status).toHaveTextContent('')
    await user.keyboard(' three')
    await counted(3)
    expect(status).toHaveTextContent('Word goal reached')
  })
})

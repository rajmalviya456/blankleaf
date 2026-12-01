import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubMedia } from '../../../tests/media'
import { App } from '../../app/App'
import { COMMANDS } from '../../commands/registry'
import { openDb, type BlankleafDB } from '../../db/db'
import { listVersions, saveVersion, VERSIONS_KEPT } from '../../db/versionsRepo'
import { registerStorage } from '../../store/dataReset'
import { servePad, setNotePad } from '../../../tests/pad'
import { createAppStore, getStore, initStore } from '../../store/store'
import { createPadDoc, padText } from '../pad/doc'
import { toastStore } from '../../ui/toast'
import { compareStore } from '../compare/compareStore'
import { phoneStore } from '../phone/phoneStore'
import { historyStore } from './historyStore'

let db: BlankleafDB
let media: ReturnType<typeof stubMedia> | undefined
const disposals: (() => void)[] = []
afterEach(async () => {
  disposals.splice(0).forEach((d) => d())
  vi.restoreAllMocks()
  media?.restore()
  act(() => historyStore.getState().close())
  act(() => compareStore.getState().close())
  registerStorage(null, null)
  db.close()
  await db.delete()
})

async function setup(phone = false) {
  media = stubMedia({ phone, touch: phone })
  phoneStore.setState({ stack: [] })
  db = openDb(`history-${Math.random()}`)
  registerStorage(db, null)
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote()
  s().updateContent(id, 'current text')
  await saveVersion(db, id, 'first draft', Date.now() - 3_600_000)
  await saveVersion(db, id, 'second draft', Date.now() - 600_000)
  render(<App />)
  return { s, id, user: userEvent.setup() }
}

/** Older versions for the note, a day ago and ten minutes apart. */
const addOlder = (id: string, count: number) =>
  db.versions.bulkAdd(
    Array.from({ length: count }, (_, i) => ({
      noteId: id,
      at: Date.now() - 86_400_000 + i * 600_000,
      content: `old draft ${i}`,
    })),
  )

/** A version's time as the list shows it. */
const labelOf = (option: HTMLElement) => option.firstElementChild!.textContent!

describe.each([
  ['laptop', false],
  ['phone', true],
])('version history (%s)', (_, phone) => {
  it('lists versions newest first, previews one and restores it, with Undo', async () => {
    const { s, id, user } = await setup(phone)
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(3))
    const items = within(dialog).getAllByRole('option')
    expect(items.map((o) => o.textContent)).toEqual([
      expect.stringMatching(/^Now/),
      expect.stringContaining('second draft'),
      expect.stringContaining('first draft'),
    ])
    await user.click(items[2])
    expect(within(dialog).getByRole('region', { name: 'Version text' })).toHaveTextContent(
      'first draft',
    )
    await user.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
    expect(s().notes[id].content).toBe('first draft')
    expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull()
    // What was there before is kept as a version, and Undo brings it straight back.
    await waitFor(async () => expect((await listVersions(db, id))[0].content).toBe('current text'))
    act(() => toastStore.getState().toasts.at(-1)!.action!.run())
    expect(s().notes[id].content).toBe('current text')
  })
})

describe('restoring a version', () => {
  it('keeps the oldest of a full history when it is the one restored, so Undo loses nothing', async () => {
    const { s, id, user } = await setup()
    await addOlder(id, VERSIONS_KEPT - 2)
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() =>
      expect(within(dialog).getAllByRole('option')).toHaveLength(VERSIONS_KEPT + 1),
    )
    await user.click(within(dialog).getAllByRole('option').at(-1)!)
    await user.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
    expect(s().notes[id].content).toBe('old draft 0')
    await waitFor(async () => expect((await listVersions(db, id))[0].content).toBe('current text'))
    act(() => toastStore.getState().toasts.at(-1)!.action!.run())
    expect(s().notes[id].content).toBe('current text')
    const kept = await listVersions(db, id)
    expect(kept.map((v) => v.content)).toContain('old draft 0')
    expect(kept).toHaveLength(VERSIONS_KEPT)
  })

  it('restores even when the text it replaces can’t be kept (storage full)', async () => {
    const { s, id, user } = await setup()
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(3))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(db.versions, 'add').mockRejectedValue(new Error('QuotaExceededError'))
    await user.click(within(dialog).getAllByRole('option')[1])
    await user.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
    expect(s().notes[id].content).toBe('second draft')
    // Said where it can be looked into, not left to fail unseen.
    await waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining('could not keep'),
        expect.anything(),
      ),
    )
  })

  it('names the version by its time as the list shows it', async () => {
    const { id, user } = await setup()
    await db.versions.add({ noteId: id, at: new Date(2025, 10, 27, 6, 44).getTime(), content: 'x' })
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(4))
    const dated = within(dialog).getAllByRole('option')[3]
    await user.click(dated)
    await user.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
    // A date keeps its capitals ("Nov 27, 2025, 6:44 AM"); "Today, 14:05" reads "today, 14:05".
    expect(toastStore.getState().toasts.at(-1)!.msg).toBe(
      `Restored the version from ${labelOf(dated)}.`,
    )
    await waitFor(async () => expect(await listVersions(db, id)).toHaveLength(4))
    act(() => historyStore.getState().open(id))
    const again = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(again).getAllByRole('option')).toHaveLength(5))
    await user.click(within(again).getAllByRole('option')[3])
    await user.click(within(again).getByRole('button', { name: 'Restore this version' }))
    expect(toastStore.getState().toasts.at(-1)!.msg).toMatch(
      /^Restored the version from (today|yesterday), \S/,
    )
  })

  it('names the version compared the same way', async () => {
    const { id, user } = await setup()
    await db.versions.add({ noteId: id, at: new Date(2025, 10, 27, 6, 44).getTime(), content: 'x' })
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(4))
    const dated = within(dialog).getAllByRole('option')[3]
    await user.click(dated)
    await user.click(within(dialog).getByRole('button', { name: 'Compare with now' }))
    expect(compareStore.getState().other?.label).toBe(`Version from ${labelOf(dated)}`)
  })
})

describe('choosing a version with the keyboard', () => {
  it('keeps the chosen version in view', async () => {
    const { id, user } = await setup()
    await addOlder(id, 30)
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    const list = within(dialog).getByRole('listbox', { name: 'Versions' })
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(33))
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    act(() => list.focus())
    await user.keyboard('{ArrowDown>20/}')
    const chosen = within(list).getAllByRole('option')[20]
    expect(chosen).toHaveAttribute('aria-selected', 'true')
    expect(list).toHaveAttribute('aria-activedescendant', chosen.id)
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' })
    expect(scroll.mock.contexts.at(-1)).toBe(chosen)
  })
})

describe('opening version history', () => {
  it('is a palette command for the active note', async () => {
    const { s, id } = await setup()
    const cmd = COMMANDS.find((c) => c.id === 'note.history')!
    expect(cmd.title).toBe('Version history…')
    act(() => cmd.run({ store: { getState: s } as never }))
    expect(historyStore.getState().noteId).toBe(id)
  })

  it('says so when a note has no earlier versions yet', async () => {
    const { s } = await setup()
    const fresh = s().newNote()
    act(() => historyStore.getState().open(fresh))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    expect(await within(dialog).findByText(/No earlier versions yet/)).toBeInTheDocument()
  })

  it('says so too when the one version saved is the text as it is now', async () => {
    const { s } = await setup()
    // An opened file, a copy or a note just unlocked: its first save is its only version.
    const opened = s().newNote({ content: 'opened from a file' })
    await saveVersion(db, opened, 'opened from a file', Date.now())
    act(() => historyStore.getState().open(opened))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    expect(await within(dialog).findByText(/No earlier versions yet/)).toBeInTheDocument()
    expect(within(dialog).getAllByRole('option')).toHaveLength(1)
  })

  it('starts on “Now” each time it opens', async () => {
    const { id, user } = await setup()
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(3))
    await user.click(within(dialog).getAllByRole('option')[2])
    await user.click(within(dialog).getByRole('button', { name: 'Restore this version' }))
    await waitFor(async () => expect(await listVersions(db, id)).toHaveLength(3))
    act(() => historyStore.getState().open(id))
    const again = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(again).getAllByRole('option')).toHaveLength(4))
    expect(within(again).getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true')
    expect(within(again).getByRole('button', { name: 'Restore this version' })).toBeDisabled()
  })

  it('on phones, Back closes it', async () => {
    const { id } = await setup(true)
    act(() => historyStore.getState().open(id))
    await screen.findByRole('dialog', { name: 'Version history' })
    expect(phoneStore.getState().stack).toEqual([{ kind: 'app', id: 'history' }])
  })
})

describe('restoring a version of a pad note', () => {
  async function openFirstDraft(id: string, user: ReturnType<typeof userEvent.setup>) {
    act(() => historyStore.getState().open(id))
    const dialog = await screen.findByRole('dialog', { name: 'Version history' })
    await waitFor(() => expect(within(dialog).getAllByRole('option')).toHaveLength(3))
    await user.click(within(dialog).getAllByRole('option')[2])
    return within(dialog).getByRole('button', { name: 'Restore this version' })
  }

  it('is not possible on a guest’s copy of an ended pad, and says why', async () => {
    const { s, id, user } = await setup()
    setNotePad(getStore(), id, { id: 'p1', role: 'guest', state: 'left', endedAt: 1 })
    const restore = await openFirstDraft(id, user)
    expect(restore).toBeDisabled()
    expect(restore).toHaveAccessibleDescription('This copy of a live pad is read-only.')
    await user.click(restore)
    expect(s().notes[id].content).toBe('current text')
  })

  it('waits on a live pad until it runs in this tab, then reaches the pad', async () => {
    const { s, id, user } = await setup()
    setNotePad(getStore(), id, { id: 'p1', role: 'owner', state: 'live' })
    const pad = servePad(getStore(), id, null)
    disposals.push(pad.dispose)
    const restore = await openFirstDraft(id, user)
    expect(restore).toBeDisabled()
    expect(restore).toHaveAccessibleDescription(
      'Restoring waits until the live pad is connected in this tab.',
    )
    const doc = createPadDoc({
      content: 'current text',
      title: '',
      language: 'auto',
      mode: 'plain',
    })
    pad.swap(doc)
    await waitFor(() => expect(restore).toBeEnabled())
    await user.click(restore)
    expect(s().notes[id].content).toBe('first draft')
    expect(padText(doc).toString()).toBe('first draft')
    // Undo goes back through the pad too.
    act(() => toastStore.getState().toasts.at(-1)!.action!.run())
    expect(padText(doc).toString()).toBe('current text')
  })

  it('Undo says it waits when the pad stopped running in this tab meanwhile', async () => {
    const { s, id, user } = await setup()
    setNotePad(getStore(), id, { id: 'p1', role: 'owner', state: 'live' })
    const doc = createPadDoc({
      content: 'current text',
      title: '',
      language: 'auto',
      mode: 'plain',
    })
    const pad = servePad(getStore(), id, doc)
    disposals.push(pad.dispose)
    const restore = await openFirstDraft(id, user)
    await waitFor(() => expect(restore).toBeEnabled())
    await user.click(restore)
    const undo = toastStore.getState().toasts.at(-1)!.action!
    pad.swap(null)
    act(() => undo.run())
    expect(s().notes[id].content).toBe('first draft')
    expect(toastStore.getState().toasts.at(-1)!.msg).toBe(
      'Undo waits until the live pad is connected in this tab.',
    )
  })
})

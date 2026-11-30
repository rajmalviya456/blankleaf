/**
 * A file of its own: the lock screen loads only when a locked note is first shown, and here it
 * hasn't been yet, so it arrives well after the arrow key that opened the note.
 */
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { App } from '../../app/App'
import { openDb, type BlankleafDB } from '../../db/db'
import { registerStorage } from '../../store/dataReset'
import { startPersistence, type Persistence } from '../../store/persistence'
import { createAppStore, initStore } from '../../store/store'
import { __setLockIterations, LOCK_ITERATIONS } from './lockCrypto'
import { lockNote } from './lockNote'
import { lockStore } from './lockStore'

let db: BlankleafDB
let persistence: Persistence

beforeAll(() => __setLockIterations(1000))
afterAll(() => __setLockIterations(LOCK_ITERATIONS))
afterEach(async () => {
  persistence?.stop()
  registerStorage(null, null)
  db.close()
  await db.delete()
})

it('stays on the tabs while the arrow keys move along them, however late the lock screen comes', async () => {
  db = openDb(`lock-late-${Math.random()}`)
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ content: 'my bank pin is 4921' })
  persistence = startPersistence(store, db, { contentDelay: 0, sessionDelay: 0 })
  registerStorage(db, persistence)
  lockStore.getState().open(id)
  await lockNote(id, 'correct horse')
  act(() => lockStore.getState().close())
  s().newNote({ content: 'another note' })

  const user = userEvent.setup()
  render(<App />)
  const tabs = screen.getAllByRole('tab')
  act(() => tabs.find((t) => t.getAttribute('aria-selected') === 'true')!.focus())
  await user.keyboard('{ArrowLeft}')
  await screen.findByLabelText('Password')
  expect(s().session.activeTabId).toBe(id)
  expect(document.activeElement).toHaveAttribute('role', 'tab')
})

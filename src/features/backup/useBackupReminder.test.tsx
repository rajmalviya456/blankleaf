import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION } from '../../db/db'
import { WELCOME_CONTENT } from '../../domain/defaults'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { toggleTaskAt } from '../checklist/taskToggle'
import { folderBackupStore } from './folderBackup'
import { initMeta } from './meta'
import { useBackupReminder } from './useBackupReminder'

const DAY = 86_400_000
const HOUR = 3_600_000
const backedUpAt = (lastBackupAt: number | null) =>
  initMeta({ schemaVersion: SCHEMA_VERSION, lastBackupAt, welcomeShown: true })

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  toastStore.getState().clear()
  folderBackupStore.setState({ status: 'off', folderName: null, savedAt: null })
  backedUpAt(null)
})

const reminders = () =>
  toastStore.getState().toasts.filter((t) => /live only in this browser/.test(t.msg))

/** Notes of one's own, last backed up eight days ago, with a weekly reminder. */
function eightDaysSinceBackup() {
  const store = initStore(createAppStore())
  store.getState().updateContent(store.getState().newNote(), 'my own words')
  const lastBackupAt = Date.now() - 8 * DAY
  backedUpAt(lastBackupAt)
  return { store, lastBackupAt }
}

it('waits until zen mode is over before asking for a backup', () => {
  const store = initStore(createAppStore())
  store.getState().updateContent(store.getState().newNote(), 'my own words')
  act(() => store.getState().toggleZen())
  renderHook(() => useBackupReminder())
  act(() => void vi.advanceTimersByTime(6000))
  expect(reminders()).toHaveLength(0)
  act(() => store.getState().toggleZen())
  act(() => void vi.advanceTimersByTime(6000))
  expect(reminders()).toHaveLength(1)
  expect(reminders()[0].msg).toBe('Your notes live only in this browser. Back up now and then.')
  expect(reminders()[0].action?.label).toBe('Back up now')
})

it('doesn’t ask while automatic backup saves to a folder', () => {
  const { lastBackupAt } = eightDaysSinceBackup()
  // Its first save comes 30 seconds after the app opens.
  folderBackupStore.setState({ status: 'on', folderName: 'Backups', savedAt: lastBackupAt })
  renderHook(() => useBackupReminder())
  act(() => void vi.advanceTimersByTime(6000))
  expect(reminders()).toHaveLength(0)
  act(() => {
    vi.advanceTimersByTime(24_000)
    backedUpAt(Date.now())
    folderBackupStore.setState({ savedAt: Date.now() })
  })
  act(() => void vi.advanceTimersByTime(2 * HOUR))
  expect(reminders()).toHaveLength(0)
})

it('still asks while automatic backup is paused, waiting for permission', () => {
  const { lastBackupAt } = eightDaysSinceBackup()
  folderBackupStore.setState({ status: 'paused', folderName: 'Backups', savedAt: lastBackupAt })
  renderHook(() => useBackupReminder())
  act(() => void vi.advanceTimersByTime(6000))
  expect(reminders()).toHaveLength(1)
})

it('asks after all when automatic backup is on but none of its saves work', () => {
  const { lastBackupAt } = eightDaysSinceBackup()
  folderBackupStore.setState({ status: 'on', folderName: 'Backups', savedAt: lastBackupAt })
  renderHook(() => useBackupReminder())
  act(() => void vi.advanceTimersByTime(6000))
  expect(reminders()).toHaveLength(0)
  act(() => void vi.advanceTimersByTime(HOUR))
  expect(reminders()).toHaveLength(1)
})

it('doesn’t ask when the only note is the welcome note with its boxes ticked, as its tour says', () => {
  const store = initStore(createAppStore())
  const s = () => store.getState()
  const id = s().newNote({ title: 'Welcome', content: WELCOME_CONTENT, mode: 'markdown' })
  const tick = (text: string, item: string) => toggleTaskAt(text, text.indexOf(item))
  // "Write something" ticked, "Open Blankleaf" unticked.
  const toured = tick(tick(WELCOME_CONTENT, '- [ ] Write something'), '- [x] Open Blankleaf')
  expect(toured).not.toBe(WELCOME_CONTENT)
  s().updateContent(id, toured)
  renderHook(() => useBackupReminder())
  act(() => void vi.advanceTimersByTime(6000))
  expect(reminders()).toHaveLength(0)
})

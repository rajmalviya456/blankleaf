import { openDb } from '../db/db'
import { insertNote } from '../db/notesRepo'
import { DEFAULT_SETTINGS, emptySession, newNoteDraft } from '../domain/defaults'
import { toastStore } from '../ui/toast'
import { clearAllData, registerMemoryJournal, registerStorage, storageCleared } from './dataReset'
import { readAllJournals, readJournal, writeJournal } from './journal'
import { startMemoryJournal } from './memoryJournal'
import { createAppStore, getStore, initStore } from './store'
import type { Persistence } from './persistence'

describe('clearAllData', () => {
  it('stops persistence, deletes the database and journal, then reloads', async () => {
    const name = `reset-${Math.random()}`
    const db = openDb(name)
    await insertNote(db, newNoteDraft(1, DEFAULT_SETTINGS))
    writeJournal({ at: 1, notes: [], session: emptySession(), settings: DEFAULT_SETTINGS })
    const stop = vi.fn()
    const announce = vi.fn()
    registerStorage(db, { stop } as unknown as Persistence, announce)
    const reload = vi.fn()

    await clearAllData(reload)

    expect(announce).toHaveBeenCalled()
    expect(stop).toHaveBeenCalled()
    expect(readJournal()).toBeNull()
    expect(reload).toHaveBeenCalled()
    const fresh = openDb(name)
    expect(await fresh.notes.count()).toBe(0)
    fresh.close()
  })

  it('without IndexedDB, stops the memory journal first so the notes aren’t written back', async () => {
    localStorage.clear()
    registerStorage(null, null)
    const store = createAppStore()
    store.getState().newNote({ content: 'secret' })
    const target = new EventTarget() as unknown as Window
    registerMemoryJournal(startMemoryJournal(store, target))

    // Reloading fires beforeunload and pagehide, which save the journal while it's running.
    await clearAllData(() => {
      target.dispatchEvent(new Event('beforeunload', { cancelable: true }))
      target.dispatchEvent(new Event('pagehide'))
    })

    expect(readAllJournals()).toEqual([])
  })

  it('removes every key the app keeps in this browser, and nothing of other sites', async () => {
    localStorage.clear()
    sessionStorage.clear()
    const own = {
      'blankleaf:dictionary': '["blankleaf"]',
      'blankleaf:theme': 'dark',
      'blankleaf:seen-version': '1.25.1',
      'blankleaf:sample-hint': 'hidden',
      'blankleaf:voice-consent': 'yes',
      'blankleaf:voice-unavailable': 'yes',
      'blankleaf:share-transport': 'channel',
      // Left from the app's old name: the next start would move it back under the new one.
      'notepadz:seen-version': '1.2.0',
    }
    for (const [k, v] of Object.entries(own)) localStorage.setItem(k, v)
    writeJournal({ at: 1, notes: [], session: emptySession(), settings: DEFAULT_SETTINGS })
    sessionStorage.setItem('blankleaf:open-share', '#s=abc')
    // Another site on the same origin (GitHub Pages serves many from one).
    localStorage.setItem('other-app:prefs', 'kept')
    sessionStorage.setItem('other-app:tab', 'kept')
    registerStorage(null, null)

    await clearAllData(() => {})

    expect(Object.keys(localStorage)).toEqual(['other-app:prefs'])
    expect(Object.keys(sessionStorage)).toEqual(['other-app:tab'])
  })
})

describe('storageCleared', () => {
  it('says so in plain words and offers to back up', () => {
    initStore(createAppStore())
    toastStore.getState().clear()
    const backUp = vi.fn()
    storageCleared(backUp)
    expect(getStore().getState().ui.saveError).toBe(
      'This browser’s storage was cleared, so changes here aren’t saved.',
    )
    const shown = toastStore.getState().toasts.at(-1)
    expect(shown?.msg).toMatch(/Back up to keep them, or reload to start over\.$/)
    expect(shown?.action?.label).toBe('Back up now')
    shown?.action?.run()
    expect(backUp).toHaveBeenCalledOnce()
  })
})

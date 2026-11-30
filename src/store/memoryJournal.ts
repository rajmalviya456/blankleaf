/**
 * When IndexedDB can't be used, the app runs in memory. This keeps a localStorage journal
 * of every non-empty note (replayed on the next start) and asks before the tab closes while
 * there is text that exists only here.
 */
import type { StoreApi } from 'zustand'
import { readJournal, writeJournal } from './journal'
import type { Note } from '../domain/types'
import type { AppStore } from './store'

const keep = (n: Note) => !!(n.content.trim() || n.title || n.locked)

export function startMemoryJournal(store: StoreApi<AppStore>, target: Window = window): () => void {
  const s = () => store.getState()
  const hasText = () => Object.values(s().notes).some(keep)
  // Until they're changed here, the settings are only the defaults (or what the journal this
  // window started from had): they must never go over settings saved in IndexedDB.
  let settingsAt = readJournal()?.settingsAt ?? 0
  const unsubscribe = store.subscribe((next, prev) => {
    if (next.settings !== prev.settings) settingsAt = Date.now()
  })

  const save = () =>
    writeJournal({
      at: Date.now(),
      notes: Object.values(s().notes).filter(keep),
      session: s().session,
      settings: s().settings,
      settingsAt,
    })

  const onHide = () => void save()
  const onVisibility = () => {
    if (target.document?.visibilityState === 'hidden') save()
  }
  const onBeforeUnload = (e: Event) => {
    save()
    if (!hasText()) return
    // Browsers show their own generic "Leave site?" text.
    e.preventDefault()
    ;(e as BeforeUnloadEvent).returnValue = ''
  }

  target.addEventListener('pagehide', onHide)
  target.addEventListener('beforeunload', onBeforeUnload)
  target.document?.addEventListener('visibilitychange', onVisibility)
  return () => {
    unsubscribe()
    target.removeEventListener('pagehide', onHide)
    target.removeEventListener('beforeunload', onBeforeUnload)
    target.document?.removeEventListener('visibilitychange', onVisibility)
  }
}

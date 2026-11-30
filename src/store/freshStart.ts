/**
 * Blankleaf opens on a blank page. Earlier notes stay saved: they're in the notes list, and the
 * tabs that were open can be brought back with "Reopen closed tab". Reloading or going back
 * keeps the note you were working on, because that isn't starting something new.
 */
import type { StoreApi } from 'zustand'
import type { AppStore } from './store'

type NavigationType = PerformanceNavigationTiming['type'] | undefined

function currentNavigation(): NavigationType {
  const [entry] = performance.getEntriesByType?.('navigation') ?? []
  return (entry as PerformanceNavigationTiming | undefined)?.type
}

export function isFreshVisit(type: NavigationType = currentNavigation()): boolean {
  return type !== 'reload' && type !== 'back_forward'
}

export function startOnBlankLeaf(store: StoreApi<AppStore>): void {
  const s = () => store.getState()
  const previous = s().session.activeTabId
  // Only a blank page never saved is this window's own: a saved one, emptied, may be open in
  // another window, which would then write into the same note.
  const isOwnBlank = (id: string | null) => {
    const note = id ? s().notes[id] : undefined
    return (
      !!note &&
      note.rev === 0 &&
      note.title === null &&
      !note.content.trim() &&
      !note.locked &&
      !note.pinned
    )
  }
  const blank = isOwnBlank(previous) ? previous! : s().newNote()
  s().setActive(blank)
  // Closed together, so "Reopen closed tab" brings them back in their order. The tab used last
  // closes last, so it comes back first. None goes to Trash: it may be open in another window.
  s().closeTabs(
    s().session.openTabIds.filter((id) => id !== blank && id !== previous),
    true,
  )
  if (previous && previous !== blank) s().closeTabs([previous], true)
  s().setSplitNote(null)
}

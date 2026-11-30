/**
 * Moving tabs without dragging them by mouse or finger: with the keyboard, in the tab strip and
 * the phone's tabs sheet, and from a tab's menu.
 */
import { KeyboardCode, type Announcements, type UniqueIdentifier } from '@dnd-kit/core'
import { createStore } from 'zustand'
import { displayTitle } from '../../domain/title'
import { tabMoveRange } from '../../store/selectors'
import { getStore } from '../../store/store'

/** Space picks a tab up (Enter is the tab's own key); Space or Enter drops it, Escape cancels. */
export const tabKeyboardCodes = {
  start: [KeyboardCode.Space],
  cancel: [KeyboardCode.Esc],
  end: [KeyboardCode.Space, KeyboardCode.Enter, KeyboardCode.Tab],
}

const titleOf = (id: UniqueIdentifier) => {
  const note = getStore().getState().notes[String(id)]
  return note ? displayTitle(note) : 'Tab'
}
/** "2 of 5": where the tab is among the open tabs. */
const placeOf = (id: UniqueIdentifier) => {
  const ids = getStore().getState().session.openTabIds
  return `${ids.indexOf(String(id)) + 1} of ${ids.length}`
}
let spokenPlace = ''

/**
 * Whether the tab being moved can be dropped where tab `id` is: pinned tabs stay among the pinned
 * ones, the rest after them (tabMoveRange). Elsewhere, no tab makes way for it, and it's never
 * said to be there.
 */
export function canDropOn(moving: UniqueIdentifier | null, id: string): boolean {
  if (moving === null) return true
  const s = getStore().getState()
  const [first, last] = tabMoveRange(s, String(moving))
  const at = s.session.openTabIds.indexOf(id)
  return at >= first && at <= last
}

/**
 * What a screen reader hears as a tab is moved with the keyboard: the note's title and where
 * it is, never its id. Only a new place is said, so the tab being over itself as it's picked
 * up doesn't cut off "Picked up…".
 */
export const tabAnnouncements: Announcements = {
  onDragStart: ({ active }) => {
    spokenPlace = placeOf(active.id)
    return `Picked up ${titleOf(active.id)}. Position ${spokenPlace}.`
  },
  onDragOver: ({ active, over }) => {
    // Never a place it can't be dropped: it can be over one for a moment as it's picked up.
    if (!over || !canDropOn(active.id, String(over.id)) || placeOf(over.id) === spokenPlace)
      return undefined
    spokenPlace = placeOf(over.id)
    return `${titleOf(active.id)} moved to position ${spokenPlace}.`
  },
  // After the move, so this is where the tab is now.
  onDragEnd: ({ active }) => `Dropped ${titleOf(active.id)} at position ${placeOf(active.id)}.`,
  onDragCancel: ({ active }) => `${titleOf(active.id)} is back at position ${placeOf(active.id)}.`,
}

/** What moving a tab from its menu said last: the tab strip reads it out. */
export const tabMoveNews = createStore<{ said: string }>()(() => ({ said: '' }))

/** Move a tab one place left (-1) or right (1), from its menu, and say where it is now. */
export function moveTabBy(id: string, by: -1 | 1): void {
  const s = getStore().getState()
  const at = s.session.openTabIds.indexOf(id)
  s.moveTab(at, at + by)
  tabMoveNews.setState({ said: `${titleOf(id)} moved to position ${placeOf(id)}.` })
}

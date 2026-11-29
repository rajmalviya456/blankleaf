/** Moving tabs with the keyboard, in the tab strip and the phone's tabs sheet. */
import { KeyboardCode, type Announcements, type UniqueIdentifier } from '@dnd-kit/core'
import { displayTitle } from '../../domain/title'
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
    if (!over || placeOf(over.id) === spokenPlace) return undefined
    spokenPlace = placeOf(over.id)
    return `${titleOf(active.id)} moved to position ${spokenPlace}.`
  },
  // After the move, so this is where the tab is now.
  onDragEnd: ({ active }) => `Dropped ${titleOf(active.id)} at position ${placeOf(active.id)}.`,
  onDragCancel: ({ active }) => `${titleOf(active.id)} is back at position ${placeOf(active.id)}.`,
}

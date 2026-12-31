/**
 * Dragging tabs along the strip by mouse, finger or keyboard. Drawn beside the tabs, not around
 * them: each tab has a Sortable here, which tells it through tabDragStore how to look and what to
 * listen for. Downloaded after start-up (loadTabDrag).
 */
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers'
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useLayoutEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useIsTouch } from '../../lib/media'
import { orderedTabs } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { canDropOn, tabAnnouncements, tabKeyboardCodes } from './tabDragA11y'
import { STILL_PX, tabDragStore, type TabDragProps } from './tabDragStore'

// Kept the same from one render to the next, so the tabs' listeners are too.
const MOUSE = { activationConstraint: { distance: 5 } }
const FINGER = { activationConstraint: { distance: STILL_PX } }
const KEYS = { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: tabKeyboardCodes }
const MODIFIERS = [restrictToHorizontalAxis]
const SPOKEN = { announcements: tabAnnouncements }

interface SortableProps extends TabDragProps {
  id: string
  /** Its place in the strip. */
  index: number
  /** Whether the tab being moved can be dropped here (canDropOn). */
  droppable: boolean
}

function Sortable({ id, index, droppable, strip }: SortableProps) {
  const renaming = useAppStore((s) => s.ui.renamingId === id)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: { draggable: renaming, droppable: !droppable },
  })
  // After every render: React has put the tabs in order by now, and the same element is no news.
  useLayoutEffect(() => {
    setNodeRef((strip.current?.children[index] as HTMLElement | undefined) ?? null)
  })
  const moved = CSS.Translate.toString(transform)
  // Before the browser paints, so a tab never shows a frame behind the drag.
  useLayoutEffect(() => {
    const drag = { attributes, listeners, transform: moved, transition, isDragging }
    tabDragStore.setState((s) => ({ drags: { ...s.drags, [id]: drag } }))
  }, [id, attributes, listeners, moved, transition, isDragging])
  useLayoutEffect(
    () => () =>
      tabDragStore.setState((s) => {
        const drags = { ...s.drags }
        delete drags[id]
        return { drags }
      }),
    [id],
  )
  return null
}

export function TabDrag({ strip }: TabDragProps) {
  const ids = useAppStore(useShallow((s) => orderedTabs(s).map((n) => n.id)))

  // Touch: hold a tab, then move it, to drag it, so a swipe still scrolls the tab strip and a
  // hold that stays still opens the tab's menu. TabItem hands a touch over once it's held; the
  // tab lifts as the finger moves off. A mouse or trackpad beside the touch screen drags as usual.
  const touch = useIsTouch()
  const finger = useSensor(TouchSensor, FINGER)
  const sensors = useSensors(
    useSensor(touch ? MouseSensor : PointerSensor, MOUSE),
    touch ? finger : null,
    useSensor(KeyboardSensor, KEYS),
  )

  // The tab being moved: it can go only to a place on its own side of the pinned tabs.
  const [moving, setMoving] = useState<UniqueIdentifier | null>(null)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setMoving(null)
    if (!over || active.id === over.id) return
    const s = getStore().getState()
    const open = s.session.openTabIds
    s.moveTab(open.indexOf(String(active.id)), open.indexOf(String(over.id)))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={MODIFIERS}
      accessibility={SPOKEN}
      onDragStart={({ active }) => setMoving(active.id)}
      onDragEnd={onDragEnd}
      onDragCancel={() => setMoving(null)}
    >
      <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
        {ids.map((id, i) => (
          <Sortable key={id} id={id} index={i} droppable={canDropOn(moving, id)} strip={strip} />
        ))}
      </SortableContext>
    </DndContext>
  )
}

import { useIsTouch, useIsWide } from '../../lib/media'
import { useScrollEdges } from '../../lib/useScrollEdges'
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
} from '@dnd-kit/sortable'
import { ChevronDown, Plus } from 'lucide-react'
import { TemplateMenu } from '../templates/TemplateMenu'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { orderedTabs } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { keepFocusOnTab } from '../editor/activeView'
import { STILL_PX } from './TabContextMenu'
import { TabItem } from './TabItem'
import { TabOverflowMenu } from './TabOverflowMenu'
import { requestCloseTab } from './requestCloseTab'
import { canDropOn, tabAnnouncements, tabKeyboardCodes, tabMoveNews } from './tabDragA11y'

/** Pixels a wheel "line" scrolls, for wheels that count in lines rather than pixels. */
const LINE_PX = 40

export function TabBar({ actions }: { actions?: ReactNode }) {
  const tabs = useAppStore(useShallow(orderedTabs))
  // Blank "Untitled" tabs are nothing to pick from, so the ⌄ menu skips them.
  const listed = tabs.filter((n) => n.title?.trim() || /\S/.test(n.content))
  const activeId = useAppStore((s) => s.session.activeTabId)
  const strip = useRef<HTMLDivElement>(null)
  const edges = useScrollEdges(strip)
  const wide = useIsWide()
  const s = () => getStore().getState()

  // Touch: hold a tab, then move it, to drag it, so a swipe still scrolls the tab strip and a
  // hold that stays still opens the tab's menu. TabItem hands a touch over once it's held; the
  // tab lifts as the finger moves off. A mouse or trackpad beside the touch screen drags as usual.
  const touch = useIsTouch()
  const finger = useSensor(TouchSensor, { activationConstraint: { distance: STILL_PX } })
  const sensors = useSensors(
    useSensor(touch ? MouseSensor : PointerSensor, { activationConstraint: { distance: 5 } }),
    touch ? finger : null,
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: tabKeyboardCodes,
    }),
  )

  // A plain mouse wheel only goes up and down: over a strip that overflows, it moves it
  // sideways. Trackpads, tilting wheels and Shift+wheel scroll sideways already; Ctrl+wheel
  // zooms. A listener of its own: React's onWheel can't keep the page from scrolling as well.
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
      if (el.scrollWidth <= el.clientWidth) return
      e.preventDefault()
      const unit =
        e.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE_PX
          : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? el.clientWidth
            : 1
      el.scrollLeft += e.deltaY * unit
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const requestClose = requestCloseTab

  // The tab being moved: it can go only to a place on its own side of the pinned tabs.
  const [moving, setMoving] = useState<UniqueIdentifier | null>(null)
  // Where Move left or Move right in a tab's menu put it.
  const moved = useStore(tabMoveNews, (n) => n.said)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setMoving(null)
    if (!over || active.id === over.id) return
    const ids = s().session.openTabIds
    s().moveTab(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
  }

  return (
    // Touch: taller, for tabs with 44px close buttons (TabItem).
    <header
      className={`flex shrink-0 items-end gap-1 bg-bg-sunken pl-1.5 pr-1 ${touch ? 'h-12' : 'h-9'}`}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToHorizontalAxis]}
        accessibility={{ announcements: tabAnnouncements }}
        onDragStart={({ active }) => setMoving(active.id)}
        onDragEnd={onDragEnd}
        onDragCancel={() => setMoving(null)}
      >
        <SortableContext items={tabs.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
          <div
            ref={strip}
            role="tablist"
            aria-label="Open notes"
            data-fade={edges}
            onKeyDown={(e) => {
              // Arrow keys, Home and End move between tabs (the WAI-ARIA tabs pattern). They
              // skip the note shown beside: choosing it would swap the two. Below 900px it
              // can't show, and its tab is one like any other.
              const side = wide ? s().session.splitNoteId : null
              const order = tabs.filter((t) => t.id !== side)
              const at = order.findIndex((t) => t.id === activeId)
              const last = order.length - 1
              const to =
                e.key === 'ArrowRight'
                  ? at === last
                    ? 0
                    : at + 1
                  : e.key === 'ArrowLeft'
                    ? at <= 0
                      ? last
                      : at - 1
                    : e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? last
                        : -1
              if (
                to < 0 ||
                !order[to] ||
                (e.target as HTMLElement).getAttribute('role') !== 'tab' ||
                // Moving a tab with the keyboard (Space, then arrows) is dnd-kit's.
                (e.target as HTMLElement).getAttribute('aria-pressed') === 'true'
              )
                return
              e.preventDefault()
              const els = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')
              const next = els[tabs.indexOf(order[to])] ?? null
              // The note it opens leaves the focus on the tab.
              keepFocusOnTab(next)
              s().setActive(order[to].id)
              next?.focus()
            }}
            className="np-fade-x flex min-w-0 items-end gap-0.5 overflow-x-auto [scrollbar-width:none]"
          >
            {tabs.map((n) => (
              <TabItem
                key={n.id}
                note={n}
                active={n.id === activeId}
                droppable={canDropOn(moving, n.id)}
                onRequestClose={requestClose}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <p aria-live="polite" className="sr-only">
        {moved}
      </p>
      <button
        type="button"
        aria-label="New note"
        title="New note"
        onClick={() => s().newNote()}
        className="mb-1 grid size-7 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg"
      >
        <Plus size={15} strokeWidth={1.75} />
      </button>
      <TemplateMenu className="mb-1 -ml-1 grid h-7 w-6 shrink-0 place-items-center rounded-md text-fg-faint outline-none hover:bg-bg-hover hover:text-fg focus-visible:bg-bg-hover">
        <ChevronDown size={12} />
      </TemplateMenu>
      <div className="flex-1" />
      <div className="mb-1 flex items-center gap-0.5">
        {listed.length > 1 && <TabOverflowMenu tabs={listed} activeId={activeId} />}
        {actions}
      </div>
    </header>
  )
}

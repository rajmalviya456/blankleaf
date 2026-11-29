import { useIsTouch } from '../../lib/media'
import { useScrollEdges } from '../../lib/useScrollEdges'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers'
import {
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable'
import { ChevronDown, Plus } from 'lucide-react'
import { TemplateMenu } from '../templates/TemplateMenu'
import { useEffect, useRef, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { orderedTabs } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { keepFocusOnTab } from '../editor/activeView'
import { TabItem } from './TabItem'
import { TabOverflowMenu } from './TabOverflowMenu'
import { requestCloseTab } from './requestCloseTab'
import { tabAnnouncements, tabKeyboardCodes } from './tabDragA11y'

/** Pixels a wheel "line" scrolls, for wheels that count in lines rather than pixels. */
const LINE_PX = 40

export function TabBar({ actions }: { actions?: ReactNode }) {
  const tabs = useAppStore(useShallow(orderedTabs))
  // Blank "Untitled" tabs are nothing to pick from, so the ⌄ menu skips them.
  const listed = tabs.filter((n) => n.title?.trim() || /\S/.test(n.content))
  const activeId = useAppStore((s) => s.session.activeTabId)
  const strip = useRef<HTMLDivElement>(null)
  const edges = useScrollEdges(strip)
  const s = () => getStore().getState()

  // Touch: press-and-hold to drag, so a swipe still scrolls the tab strip.
  const touch = useIsTouch()
  const sensors = useSensors(
    useSensor(
      touch ? TouchSensor : PointerSensor,
      touch
        ? { activationConstraint: { delay: 200, tolerance: 5 } }
        : { activationConstraint: { distance: 5 } },
    ),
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

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const ids = s().session.openTabIds
    s().moveTab(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
  }

  return (
    <header className="flex h-9 shrink-0 items-end gap-1 bg-bg-sunken pl-1.5 pr-1">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToHorizontalAxis]}
        accessibility={{ announcements: tabAnnouncements }}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={tabs.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
          <div
            ref={strip}
            role="tablist"
            aria-label="Open notes"
            data-fade={edges}
            onKeyDown={(e) => {
              // Arrow keys, Home and End move between tabs (the WAI-ARIA tabs pattern). They
              // skip the note shown beside: choosing it would swap the two.
              const side = s().session.splitNoteId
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
                onRequestClose={requestClose}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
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

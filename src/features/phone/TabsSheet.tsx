import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import * as Dialog from '@radix-ui/react-dialog'
import { GripVertical, LayoutTemplate, MoreHorizontal, Pin, Plus, RotateCcw, X } from 'lucide-react'
import { TemplateMenu } from '../templates/TemplateMenu'
import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { orderedTabs } from '../../store/selectors'
import { getStore, useAppStore } from '../../store/store'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { RenameInput } from '../tabs/RenameInput'
import { requestCloseTab } from '../tabs/requestCloseTab'
import { canDropOn, tabAnnouncements, tabKeyboardCodes, tabMoveNews } from '../tabs/tabDragA11y'
import { phoneStore } from './phoneStore'

const LONG_PRESS_MS = 500
const small = 'grid size-11 shrink-0 place-items-center rounded-lg text-fg-muted active:bg-bg-hover'

/**
 * Where focus goes as a row's tab closes, rather than to the sheet as a whole: the next row's
 * Close, or the one before it, or else the sheet's first control.
 */
function focusAfterClose(button: HTMLElement): HTMLElement | null {
  const row = button.closest('li')
  const near = row?.nextElementSibling ?? row?.previousElementSibling
  const close = near?.querySelector<HTMLElement>('[data-action="close"]')
  if (close) return close
  const sheet = button.closest('[role="dialog"]')
  const controls = [...(sheet?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
  return controls.find((b) => !row?.contains(b)) ?? null
}

/** The long-press under way on the sheet's rows, if any: there's one at a time. */
type Press = RefObject<ReturnType<typeof setTimeout> | undefined>

interface RowProps {
  note: Note
  active: boolean
  /** Whether the tab being moved can be dropped here (canDropOn). */
  droppable: boolean
  pressRef: Press
}

function Row({ note, active, droppable, pressRef }: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: note.id, disabled: { droppable: !droppable } })
  const renaming = useAppStore((s) => s.ui.renamingId === note.id)
  const title = displayTitle(note)
  const pinned = useId()
  const s = () => getStore().getState()
  // Unless another note's rename has started meanwhile (its box took this one's place).
  const stopRenaming = () => {
    if (s().ui.renamingId === note.id) s().setUi({ renamingId: null })
  }
  const endPress = () => {
    clearTimeout(pressRef.current)
    pressRef.current = undefined
  }
  const longPress = useRef(false)
  const actions = () => phoneStore.getState().open({ kind: 'tabActions', noteId: note.id })
  const row = useRef<HTMLLIElement | null>(null)
  // With many tabs, open the sheet scrolled to the current one.
  useEffect(() => {
    if (active) row.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active])
  // Enter or Escape in the rename box: focus goes back to the title it stood in for.
  const titleButton = useRef<HTMLButtonElement>(null)
  const refocusTitle = useRef(false)
  useEffect(() => {
    if (renaming || !refocusTitle.current) return
    refocusTitle.current = false
    titleButton.current?.focus()
  }, [renaming])

  return (
    <li
      ref={(el) => {
        setNodeRef(el)
        row.current = el
      }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={[
        'flex items-center gap-0.5 rounded-xl pr-1',
        // Lifted while it's moved: over the rows making way for it, on a background of its own.
        isDragging ? 'relative z-10 bg-bg-elev shadow-lg ring-1 ring-border' : '',
        // The current tab's tint, laid over that background rather than in place of it.
        active && isDragging
          ? 'bg-[image:linear-gradient(var(--accent-soft),var(--accent-soft))]'
          : '',
        active && !isDragging ? 'bg-accent-soft' : '',
      ].join(' ')}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={`Reorder ${title}`}
        className={small + ' touch-none cursor-grab'}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={16} />
      </button>
      {renaming ? (
        <div className="flex h-12 min-w-0 flex-1 items-center">
          <RenameInput
            initial={note.title ?? title}
            onCommit={(v) => {
              s().renameNote(note.id, v)
              stopRenaming()
            }}
            onCancel={stopRenaming}
            onKeyboardDone={() => (refocusTitle.current = true)}
          />
        </div>
      ) : (
        <button
          ref={titleButton}
          type="button"
          aria-label={title}
          // Its pin is said too, after the title.
          aria-describedby={note.pinned ? pinned : undefined}
          aria-current={active ? 'true' : undefined}
          onClick={() => {
            // The click that ends a long-press only opened the actions.
            if (longPress.current) return void (longPress.current = false)
            s().setActive(note.id)
            phoneStore.getState().closeAll()
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            endPress()
            longPress.current = true
            actions()
          }}
          onPointerDown={() => {
            longPress.current = false
            // A second finger (a pinch, a two-finger tap) is no long-press: it cancels the
            // first one's, on this row or another.
            if (pressRef.current !== undefined) return endPress()
            pressRef.current = setTimeout(() => {
              pressRef.current = undefined
              longPress.current = true
              actions()
            }, LONG_PRESS_MS)
          }}
          onPointerUp={endPress}
          onPointerLeave={endPress}
          onPointerCancel={endPress}
          className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left text-ui-15 select-none"
        >
          {note.pinned && (
            <>
              <Pin size={13} className="shrink-0 text-warn" aria-hidden />
              <span id={pinned} hidden>
                Pinned
              </span>
            </>
          )}
          <span
            dir="auto"
            className={['truncate', active ? 'font-semibold text-fg' : 'text-fg'].join(' ')}
          >
            {title}
          </span>
        </button>
      )}
      <button type="button" aria-label={`Actions for ${title}`} onClick={actions} className={small}>
        <MoreHorizontal size={18} />
      </button>
      <button
        type="button"
        aria-label={`Close ${title}`}
        data-action="close"
        onClick={(e) => {
          const next = focusAfterClose(e.currentTarget)
          requestCloseTab(note.id)
          // Closed (a pinned tab asks first): the row and this button go with it.
          if (!s().session.openTabIds.includes(note.id)) next?.focus()
        }}
        className={small}
      >
        <X size={17} />
      </button>
    </li>
  )
}

/** Bottom sheet with every open tab: switch, close, act on, rename and reorder them. */
export function TabsSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const tabs = useAppStore(useShallow(orderedTabs))
  const activeId = useAppStore((s) => s.session.activeTabId)
  const canReopen = useAppStore((s) => s.session.closedStack.length > 0)
  // Where Move up or Move down in a row's actions put it.
  const moved = useStore(tabMoveNews, (n) => n.said)
  const s = () => getStore().getState()
  const sensors = useSensors(
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: tabKeyboardCodes,
    }),
  )
  // The tab being moved: it can go only to a place on its own side of the pinned tabs, and
  // Escape puts it back without closing the sheet as well.
  const [dragged, setDragged] = useState<UniqueIdentifier | null>(null)
  const pressRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragged(null)
    if (!over || active.id === over.id) return
    const ids = s().session.openTabIds
    s().moveTab(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
  }
  // One line each, even 320px wide.
  const footerBtn =
    'flex h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl text-ui-15 active:bg-bg-hover disabled:opacity-40'

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => dragged !== null && e.preventDefault()}
          className="fixed left-1/2 top-[10vh] flex w-96 -translate-x-1/2 flex-col px-2"
        >
          <Dialog.Title className="px-3 pb-1 text-ui-12 font-semibold uppercase tracking-wider text-fg-faint">
            Open tabs
          </Dialog.Title>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            accessibility={{ announcements: tabAnnouncements }}
            onDragStart={({ active }) => setDragged(active.id)}
            onDragEnd={onDragEnd}
            onDragCancel={() => setDragged(null)}
          >
            <SortableContext items={tabs.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              <ul aria-label="Open tabs" className="max-h-[60dvh] space-y-0.5 overflow-y-auto">
                {tabs.map((n) => (
                  <Row
                    key={n.id}
                    note={n}
                    active={n.id === activeId}
                    droppable={canDropOn(dragged, n.id)}
                    pressRef={pressRef}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
          <p aria-live="polite" className="sr-only">
            {moved}
          </p>
          <div className="mt-1 flex gap-1 border-t border-border pt-1">
            <button
              type="button"
              className={footerBtn + ' text-accent'}
              onClick={() => {
                s().newNote()
                phoneStore.getState().closeAll()
              }}
            >
              <Plus size={17} /> New note
            </button>
            <TemplateMenu
              className="grid size-12 shrink-0 place-items-center rounded-xl text-accent active:bg-bg-hover"
              onPicked={() => phoneStore.getState().closeAll()}
            >
              <LayoutTemplate size={18} />
            </TemplateMenu>
            <button
              type="button"
              title="Reopen closed tab"
              disabled={!canReopen}
              className={footerBtn + ' text-fg'}
              onClick={() => {
                s().reopenClosedTab()
                phoneStore.getState().closeAll()
              }}
            >
              <RotateCcw size={16} /> Reopen tab
            </button>
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

import { useIsTouch } from '../../lib/media'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { LockKeyhole, Pin, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { getStore, useAppStore } from '../../store/store'
import { RenameInput } from './RenameInput'
import { STILL_PX, TabContextMenu } from './TabContextMenu'

/** How long a finger holds a tab still before moving it drags the tab. */
const HOLD_MS = 200

interface Props {
  note: Note
  active: boolean
  /** Whether the tab being moved can be dropped here (canDropOn). */
  droppable?: boolean
  onRequestClose(id: string): void
}

export function TabItem({ note, active, droppable = true, onRequestClose }: Props) {
  const touch = useIsTouch()
  const renaming = useAppStore((s) => s.ui.renamingId === note.id)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
    disabled: { draggable: renaming, droppable: !droppable },
  })
  // The tab's element, kept in state so the rename box can float over it.
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el)
      setNode(el)
    },
    [setNodeRef],
  )
  const title = displayTitle(note)
  const s = () => getStore().getState()
  // Unless another note's rename has started meanwhile (its box took this one's place).
  const stopRenaming = () => {
    if (s().ui.renamingId === note.id) s().setUi({ renamingId: null })
  }

  useEffect(() => {
    if (active) node?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active, node])

  // Touch: the drag gets a finger only once it has held the tab still for a moment, and the tab
  // lifts as it then moves (TabBar). Moving sooner is a swipe, which scrolls the strip; holding
  // on opens the tab's menu instead.
  const pickUp = listeners?.onTouchStart
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const held = useRef(false)
  const letGo = () => {
    clearTimeout(hold.current)
    downAt.current = null
    held.current = false
  }
  const holdToDrag = {
    onTouchStart(e: TouchEvent<HTMLDivElement>) {
      letGo()
      const t = e.touches[0]
      // A second finger (a pinch) drags nothing, nor does one on a tab being renamed.
      if (e.touches.length !== 1 || !t || !pickUp) return
      downAt.current = { x: t.clientX, y: t.clientY }
      hold.current = setTimeout(() => {
        held.current = true
        pickUp(e)
      }, HOLD_MS)
    },
    onTouchMove(e: TouchEvent<HTMLDivElement>) {
      const at = downAt.current
      const t = e.touches[0]
      if (!held.current && at && t && Math.hypot(t.clientX - at.x, t.clientY - at.y) > STILL_PX)
        letGo()
    },
    onTouchEnd: letGo,
    onTouchCancel: letGo,
  }
  // Held, the finger moves the tab, not the strip. React's touch handlers can't stop the strip
  // scrolling (they're passive), so this one is the page's own.
  useEffect(() => {
    if (!touch || !node) return
    const keep = (e: globalThis.TouchEvent) => {
      if (held.current && e.cancelable) e.preventDefault()
    }
    node.addEventListener('touchmove', keep, { passive: false })
    return () => node.removeEventListener('touchmove', keep)
  }, [touch, node])

  const tabClass = [
    'group relative flex max-w-56 min-w-24 shrink-0 cursor-default select-none items-center gap-1 rounded-t-md pl-3 text-ui-12.5',
    // Touch: tall enough for a 44px close button.
    touch ? 'h-11' : 'h-7 pr-1.5',
    active
      ? 'bg-bg text-fg shadow-[inset_0_2px_0_var(--accent)]'
      : 'text-fg-muted hover:bg-bg-hover hover:text-fg',
    isDragging ? 'z-10 opacity-80' : '',
  ].join(' ')

  // The close button sits next to (not inside) the role="tab" element so no interactive
  // control is nested in another. The wrapper carries the drag transform and menus.
  return (
    <TabContextMenu note={note} onClose={onRequestClose}>
      <div
        ref={setRef}
        role="none"
        style={{ transform: CSS.Translate.toString(transform), transition }}
        title={title}
        onDoubleClick={() => s().setUi({ renamingId: note.id })}
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault() // no autoscroll on middle-click
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault()
            onRequestClose(note.id)
          }
        }}
        className={tabClass}
      >
        <div
          {...attributes}
          {...listeners}
          // In place of the drag's own touch-down, which it gets once the tab has been held.
          {...(touch ? holdToDrag : {})}
          role="tab"
          aria-selected={active}
          aria-roledescription={undefined}
          tabIndex={active ? 0 : -1}
          onClick={() => s().setActive(note.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch outline-none focus-visible:underline"
        >
          {note.pinned && (
            <Pin aria-label="Pinned" size={11} strokeWidth={2} className="shrink-0 text-warn" />
          )}
          {note.locked && (
            <LockKeyhole
              aria-label="Locked"
              size={11}
              strokeWidth={2}
              className="shrink-0 text-fg-muted"
            />
          )}
          {note.pad?.state === 'live' && (
            // Others can edit it: a mark of its own, not just a colour.
            <Users
              role="img"
              aria-label="Live pad"
              size={11}
              strokeWidth={2}
              className="shrink-0 text-accent"
            />
          )}
          <span dir="auto" className="min-w-0 flex-1 truncate">
            {title}
          </span>
        </div>
        {/* Once the tab is on the page: the rename box measures it to float over it. */}
        {renaming && node && (
          <RenameInput
            anchor={node}
            initial={note.title ?? title}
            onCommit={(v) => {
              s().renameNote(note.id, v)
              stopRenaming()
            }}
            onCancel={stopRenaming}
            onKeyboardDone={() => node?.querySelector<HTMLElement>('[role="tab"]')?.focus()}
          />
        )}
        {!note.pinned && !renaming && (
          // Mouse affordance only: hidden from assistive tech because a tablist may contain
          // only tabs. Keyboard/screen-reader users close with Mod2+W or the tab's menu.
          <button
            type="button"
            aria-hidden="true"
            aria-label={`Close ${title}`}
            tabIndex={-1}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onRequestClose(note.id)
            }}
            className={[
              'grid shrink-0 place-items-center rounded text-fg-faint hover:text-fg',
              // Over a hovered tab's grey, a lighter shade; over the open tab's own, the grey.
              active ? 'hover:bg-bg-hover' : 'hover:bg-bg-elev',
              // A finger needs 44px; a mouse pointer, much less.
              touch ? 'size-11' : 'size-4.5',
              // No hover on touch screens: keep every close button visible. While hidden, it
              // takes no clicks, so none closes a tab by mistake.
              active || touch
                ? 'opacity-100'
                : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus:pointer-events-auto focus:opacity-100',
            ].join(' ')}
          >
            <X size={12} strokeWidth={2} />
          </button>
        )}
      </div>
    </TabContextMenu>
  )
}

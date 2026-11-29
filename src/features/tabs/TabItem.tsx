import { useIsTouch } from '../../lib/media'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { LockKeyhole, Pin, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { displayTitle } from '../../domain/title'
import type { Note } from '../../domain/types'
import { getStore, useAppStore } from '../../store/store'
import { RenameInput } from './RenameInput'
import { TabContextMenu } from './TabContextMenu'

interface Props {
  note: Note
  active: boolean
  onRequestClose(id: string): void
}

export function TabItem({ note, active, onRequestClose }: Props) {
  const touch = useIsTouch()
  const renaming = useAppStore((s) => s.ui.renamingId === note.id)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
    disabled: renaming,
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

  const tabClass = [
    'group relative flex h-7 max-w-56 min-w-24 shrink-0 cursor-default select-none items-center gap-1 rounded-t-md pl-3 pr-1.5 text-[12.5px]',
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
          <span className="min-w-0 flex-1 truncate">{title}</span>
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
              'grid size-4.5 shrink-0 place-items-center rounded text-fg-faint hover:bg-bg-hover hover:text-fg',
              // No hover on touch screens: keep every close button visible.
              active || touch
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 focus:opacity-100',
            ].join(' ')}
          >
            <X size={12} strokeWidth={2} />
          </button>
        )}
      </div>
    </TabContextMenu>
  )
}

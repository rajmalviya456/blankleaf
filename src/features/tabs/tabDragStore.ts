/**
 * Dragging tabs along the strip, as the tab strip sees it. The code that does it (TabDrag, with
 * dnd-kit) downloads once the app is up. It runs beside the tabs rather than around them, so its
 * arrival replaces none of them: focus, a half-typed name and an open menu stay as they are.
 */
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'
import type { ComponentType, RefObject } from 'react'
import { createStore } from 'zustand'
import { retryable } from '../../lib/retryable'

/** A finger that stays within this many pixels of where it came down is holding still. */
export const STILL_PX = 5

/** What a tab needs from the drag code: what to put on it, and where it is just now. */
export interface TabDragState {
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  transform: string | undefined
  transition: string | undefined
  isDragging: boolean
}

export interface TabDragProps {
  /** The tab strip, whose children are the open tabs in order. */
  strip: RefObject<HTMLElement | null>
}

export type TabDragCode = ComponentType<TabDragProps>

interface TabDragStore {
  /** Null until it has downloaded. */
  Engine: TabDragCode | null
  /** By note id. */
  drags: Record<string, TabDragState>
}

export const tabDragStore = createStore<TabDragStore>()(() => ({ Engine: null, drags: {} }))

const load = retryable(() => import('./TabDrag'))

/**
 * Get the drag code. If it can't download, tabs do all else, and move from their menu; pointing
 * at them tries again.
 */
export const loadTabDrag = (): Promise<void> =>
  load().then(
    (m) => tabDragStore.setState({ Engine: m.TabDrag }),
    (e: unknown) => console.error('Blankleaf: couldn’t load dragging tabs', e),
  )

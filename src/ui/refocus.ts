import { getActiveView } from '../features/editor/activeView'

/** Focus `el` if it can still take it; false if it's gone, hidden or disabled. */
export function refocus(el: Element | null): boolean {
  if (!(el instanceof HTMLElement) || el === document.body || !el.isConnected) return false
  const view = getActiveView()
  // The editor's own focus() puts its cursor and selection back as they were.
  if (view && el === view.contentDOM) view.focus()
  else el.focus({ preventScroll: true })
  return document.activeElement === el
}

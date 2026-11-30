/**
 * Where focus goes as a Tabs sheet row's tab closes (or moves to Trash), rather than to the
 * sheet as a whole: the next row's Close, or the one before it, or else the sheet's first
 * control. `from` is a control in that row.
 */
export function focusAfterClose(from: Element): HTMLElement | null {
  const row = from.closest('li')
  const near = row?.nextElementSibling ?? row?.previousElementSibling
  const close = near?.querySelector<HTMLElement>('[data-action="close"]')
  if (close) return close
  const sheet = from.closest('[role="dialog"]')
  const controls = [...(sheet?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])]
  return controls.find((b) => !row?.contains(b)) ?? null
}

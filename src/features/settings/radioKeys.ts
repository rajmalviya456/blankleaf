import type { KeyboardEvent } from 'react'

/**
 * Arrow keys, Home and End on option `i` of a radio group: move to another option and choose
 * it. Past either end wraps round to the other. The options are the group's children, in order.
 */
export function onRadioKey(
  e: KeyboardEvent<HTMLElement>,
  i: number,
  count: number,
  choose: (to: number) => void,
): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  const last = count - 1
  const next =
    e.key === 'ArrowRight' || e.key === 'ArrowDown'
      ? i + 1
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? last
            : null
  if (next === null) return
  e.preventDefault()
  const to = next > last ? 0 : next < 0 ? last : next
  choose(to)
  ;(e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus()
}

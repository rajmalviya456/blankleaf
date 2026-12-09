import { useMemo, useSyncExternalStore } from 'react'
import type { PadRow } from '../../db/db'
import { getPadHost, subscribePadHost } from './padStore'

const NONE: PadRow[] = []
const noop = () => () => {}

/**
 * The live pads this browser started (as owner), re-rendering as they change. Empty until the
 * pad host has loaded: before that, no pad runs here.
 */
export function useOwnedPads(): PadRow[] {
  const host = useSyncExternalStore(subscribePadHost, getPadHost)
  const all = useSyncExternalStore(host ? host.subscribe : noop, () => host?.active() ?? NONE)
  return useMemo(() => {
    const owned = all.filter((r) => r.role === 'owner')
    return owned.length ? owned : NONE
  }, [all])
}

/** "1 live pad", "3 live pads"; null for none. */
export const livePadsLabel = (n: number): string | null =>
  n ? `${n} live pad${n === 1 ? '' : 's'}` : null

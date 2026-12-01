import { useEffect, useState } from 'react'
import type { PadHost } from './padHost'
import { getPadHost, loadPadHost } from './padStore'

/**
 * The pad host for a pad dialog, loading it if need be (Yjs and PeerJS come with it); an error
 * message if it can't load (no browser storage, or its code didn't download).
 */
export function usePadHost(): { host: PadHost | null; error: string | null } {
  const [host, setHost] = useState(getPadHost)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (host) return
    let alive = true
    loadPadHost().then(
      (h) => alive && setHost(h),
      (e: unknown) =>
        alive &&
        setError(
          e instanceof Error
            ? e.message
            : 'Couldn’t load live pads. Check your connection and try again.',
        ),
    )
    return () => {
      alive = false
    }
  }, [host])
  return { host, error }
}

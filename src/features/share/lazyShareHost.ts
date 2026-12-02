/**
 * The share host as start-up holds it: its code (the encryption and the transports with it) loads
 * right after the app starts rather than as part of it (live pads spec §7.6 keeps the start-up
 * bundle small). Until then it has no shares, as a host has none before resume() has read them;
 * everything else waits for the code, and a failed download is tried again on the next call.
 */
import type { ShareRow } from '../../db/db'
import type { ShareHost } from './host'

const NONE: ShareRow[] = []
const NO_IDS: readonly string[] = []

export function lazyShareHost(load: () => Promise<ShareHost>): ShareHost {
  let host: ShareHost | null = null
  let loading: Promise<ShareHost> | null = null
  let disposed = false
  const subs = new Set<() => void>()
  const notify = () => subs.forEach((cb) => cb())

  const get = (): Promise<ShareHost> => {
    if (loading) return loading
    const started = load().then((h) => {
      if (disposed) h.dispose()
      else {
        host = h
        h.subscribe(notify)
        notify()
      }
      return h
    })
    loading = started
    started.catch(() => {
      if (loading === started) loading = null
    })
    return started
  }
  /** Only for a share that's listed, which needs the host loaded. */
  const loaded = (): ShareHost => {
    if (!host) throw new Error('The share host hasn’t loaded yet.')
    return host
  }

  return {
    create: (note, o) => get().then((h) => h.create(note, o)),
    stop: (id) => get().then((h) => h.stop(id)),
    resume: () => get().then((h) => h.resume()),
    refresh: () => get().then((h) => h.refresh()),
    stopServing: (id) =>
      void get().then(
        (h) => h.stopServing(id),
        (e: unknown) => console.error('Blankleaf: the share host failed to load', e),
      ),
    active: () => host?.active() ?? NONE,
    reconnecting: () => host?.reconnecting() ?? NO_IDS,
    linkFor: (row) => loaded().linkFor(row),
    messageFor: (row) => loaded().messageFor(row),
    subscribe(cb) {
      subs.add(cb)
      return () => {
        subs.delete(cb)
      }
    },
    dispose() {
      disposed = true
      host?.dispose()
      subs.clear()
    },
  }
}

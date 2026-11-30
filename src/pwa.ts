import { registerSW } from 'virtual:pwa-register'
import { toast, toastStore } from './ui/toast'

/**
 * Register the service worker; offer (never force) a reload when a new version is ready. A new
 * version waits until Reload is chosen (which sends it SKIP_WAITING) or every window has closed.
 */
export function setupPwa(): void {
  if (!('serviceWorker' in navigator)) return
  let registration: ServiceWorkerRegistration | undefined
  let prompt: number | null = null
  let reloading = false
  const reload = () => {
    if (reloading) return
    reloading = true
    location.reload()
  }
  const update = registerSW({
    onRegisteredSW: (_url, r) => void (registration = r),
    onNeedRefresh() {
      // A version found long after the page opened is reported twice (installed, then
      // waiting): one prompt is enough, and one Reload swaps in whatever is waiting.
      if (prompt !== null && toastStore.getState().toasts.some((t) => t.id === prompt)) return
      prompt = toast('A new version of Blankleaf is ready.', {
        durationMs: 0,
        action: {
          label: 'Reload',
          run: () => {
            // Already swapped in (Reload chosen in another window): loading the page again is all.
            if (!registration?.waiting) return reload()
            // vite-plugin-pwa reloads only a window that had a worker when it opened, so not a
            // first visit's: reload here once the new version takes over.
            navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true })
            void update(true)
          },
        },
      })
    },
    onNeedReload: reload,
    onOfflineReady() {
      toast('Blankleaf now works offline.')
    },
  })
}

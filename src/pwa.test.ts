import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupPwa } from './pwa'
import { toast, toastStore } from './ui/toast'

// The update flow as the built app runs it: vite-plugin-pwa's register code (the dev server only
// has a stand-in) with workbox-window's browser build, against a fake of the service workers.
// Run from its file, Node would hand that code workbox-window's UMD build, so it's run here.
vi.mock('virtual:pwa-register', async () => {
  const { readFileSync } = await import('node:fs')
  const { createRequire } = await import('node:module')
  const file = createRequire(import.meta.url).resolve(
    'vite-plugin-pwa/dist/client/build/register.js',
  )
  const source = readFileSync(file, 'utf8')
    .replace('import("workbox-window")', 'loadWorkbox()')
    .replace(/export\s*\{\s*registerSW\s*\};?\s*$/, 'return registerSW;')
  if (!source.includes('loadWorkbox()') || !source.includes('return registerSW;'))
    throw new Error('vite-plugin-pwa’s register code has changed: update this test')
  return { registerSW: new Function('loadWorkbox', source)(() => import('workbox-window')) }
})

const READY = 'A new version of Blankleaf is ready.'
/** What vite-plugin-pwa registers before the build fills in the real file name. */
const SW_URL = new URL('__SW__', location.href).href

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installing'
  readonly scriptURL = SW_URL
  readonly messages: unknown[] = []
  postMessage(data: unknown, ports?: MessagePort[]) {
    this.messages.push(data)
    ports?.forEach((p) => p.close())
  }
  becomes(state: ServiceWorkerState) {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null
  waiting: FakeWorker | null = null
  active: FakeWorker | null = null
  readonly listening = new Set<string>()
  addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
    this.listening.add(args[0])
    super.addEventListener(...args)
  }
  update = async () => {}
}

/** The browser's service workers for this page: `controlled` when an earlier visit installed one. */
function fakeServiceWorkers({ controlled }: { controlled: boolean }) {
  const registration = new FakeRegistration()
  if (controlled) {
    registration.active = new FakeWorker()
    registration.active.state = 'activated'
  }
  const container = Object.assign(new EventTarget(), {
    controller: registration.active as FakeWorker | null,
    register: vi.fn(async () => registration),
  })
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container })
  /** A new worker found by the browser's update check, installed and waiting (or not). */
  const install = (next: FakeWorker, { waits = true } = {}) => {
    registration.installing = next
    registration.dispatchEvent(new Event('updatefound'))
    registration.installing = null
    if (waits) registration.waiting = next
    next.becomes('installed')
  }
  /** `next` takes over this page: the first install claiming it, or an update after SKIP_WAITING. */
  const takeOver = (next: FakeWorker) => {
    registration.waiting = null
    registration.active = next
    next.becomes('activated')
    container.controller = next
    container.dispatchEvent(new Event('controllerchange'))
  }
  return { registration, container, install, takeOver }
}

const prompts = () => toastStore.getState().toasts.filter((t) => t.msg === READY)
/** workbox-window reports a worker as waiting 200 ms after it installs. */
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

let reload: ReturnType<typeof vi.fn>
beforeEach(() => {
  toastStore.getState().clear()
  reload = vi.fn()
  vi.stubGlobal('location', { ...location, reload })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

async function start(controlled: boolean) {
  const sw = fakeServiceWorkers({ controlled })
  setupPwa()
  await vi.waitFor(() => expect(sw.registration.listening.has('updatefound')).toBe(true))
  return sw
}

describe('new versions', () => {
  it('asks once about a new version found more than a minute after the page opened', async () => {
    const sw = await start(true)
    // workbox-window treats an update found this late as another tab's.
    const opened = performance.now()
    vi.spyOn(performance, 'now').mockReturnValue(opened + 61_000)
    sw.install(new FakeWorker())
    await pause(300)
    expect(prompts()).toHaveLength(1)
  })

  it('keeps asking while other messages come and go', async () => {
    const sw = await start(true)
    sw.install(new FakeWorker())
    await vi.waitFor(() => expect(prompts()).toHaveLength(1))
    for (let i = 0; i < 4; i++) toast(`Moved note ${i} to Trash`)
    expect(prompts()).toHaveLength(1)
  })

  it('waits for the person: nothing reloads or swaps until Reload is chosen', async () => {
    const sw = await start(false)
    // First visit: the worker installs and takes this page over (clientsClaim) with no prompt.
    const first = new FakeWorker()
    sw.install(first, { waits: false })
    sw.takeOver(first)
    await vi.waitFor(() =>
      expect(toastStore.getState().toasts.map((t) => t.msg)).toContain(
        'Blankleaf now works offline.',
      ),
    )
    // Later, a new version: it waits until asked to take over.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 61_000)
    const next = new FakeWorker()
    sw.install(next)
    await vi.waitFor(() => expect(prompts()).toHaveLength(1))
    await pause(300)
    expect(next.messages).toEqual([])
    expect(reload).not.toHaveBeenCalled()

    prompts()[0].action!.run()
    await vi.waitFor(() => expect(next.messages).toEqual([{ type: 'SKIP_WAITING' }]))
    expect(reload).not.toHaveBeenCalled()
    sw.takeOver(next)
    // A first visit's tab reloads too, not only one that had a worker when it opened.
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('Reload still reloads after another window has swapped in the new version', async () => {
    const sw = await start(false)
    const first = new FakeWorker()
    sw.install(first, { waits: false })
    sw.takeOver(first)
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 61_000)
    const next = new FakeWorker()
    sw.install(next)
    await vi.waitFor(() => expect(prompts()).toHaveLength(1))
    // Reload chosen in another window: the new version takes this one over too, without a reload.
    sw.takeOver(next)
    expect(reload).not.toHaveBeenCalled()
    prompts()[0].action!.run()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('Reload in a window that already had a worker reloads it once', async () => {
    const sw = await start(true)
    const next = new FakeWorker()
    sw.install(next)
    await vi.waitFor(() => expect(prompts()).toHaveLength(1))
    prompts()[0].action!.run()
    await vi.waitFor(() => expect(next.messages).toEqual([{ type: 'SKIP_WAITING' }]))
    sw.takeOver(next)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

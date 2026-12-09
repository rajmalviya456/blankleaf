import '@testing-library/jest-dom/vitest'
import 'fake-indexeddb/auto'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// Lazy-loaded dialogs and previews can take over the default 1s to appear on a busy machine.
configure({ asyncUtilTimeout: 5000 })

// jsdom gaps used by Radix UI and dnd-kit.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= function () {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}
// CodeMirror measures text through Range rects, which jsdom doesn't implement.
const emptyRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList
Range.prototype.getClientRects ??= emptyRects
Range.prototype.getBoundingClientRect ??= () => new DOMRect()

const realSetTimeout = globalThis.setTimeout

afterEach(async () => {
  // After each file's own afterEach hooks (they run in reverse order, these last): a test that
  // fails before putting the clock back must not leave fake timers, or its storage, to the next.
  vi.useRealTimers()
  cleanup()
  // Unmounting the phone layout steps back over its history entries, which lands a moment later:
  // it must not land in the next test, where it would be a Back press.
  for (let i = 0; i < 200 && globalThis.history?.state?.npOverlay; i++)
    await new Promise((r) => realSetTimeout(r, 5))
  localStorage.clear()
})

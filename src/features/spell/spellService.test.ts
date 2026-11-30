import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SpellRequest } from './spellWorker'

const KNOWN = new Set(['the', 'cat'])
/** How many more times the dictionary fails to download (offline the first time). */
let failures = 0

/** Stands in for the spell worker, answering as spellWorker.ts does. */
class FakeSpellWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  private ready = false
  postMessage(m: SpellRequest) {
    const reply = (data: object) =>
      queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ...data } } as MessageEvent))
    if (m.type === 'init') {
      if (failures > 0 && failures--) return reply({ error: 'TypeError: Failed to fetch' })
      this.ready = true
      return reply({ result: true })
    }
    if (!this.ready) return reply({ error: 'Error: Spell checker not ready' })
    if (m.type === 'check') return reply({ result: m.words.filter((w) => !KNOWN.has(w)) })
    reply({ result: m.type === 'suggest' ? [] : true })
  }
  terminate() {}
}

/** A fresh spell service module (no dictionary loaded yet) and the toasts it shows. */
async function fresh() {
  vi.resetModules()
  const { getSpellService } = await import('./spellService')
  const { toastStore } = await import('../../ui/toast')
  return { getSpellService, toasts: () => toastStore.getState().toasts.map((t) => t.msg) }
}

const OFFLINE =
  'Spell check needs a connection the first time — it’ll start when you’re back online.'

beforeEach(() => void vi.stubGlobal('Worker', FakeSpellWorker))
afterEach(() => {
  vi.unstubAllGlobals()
  failures = 0
})

describe('spell check dictionary', () => {
  it('tries the download again after one that failed, saying why once', async () => {
    failures = 1
    const { getSpellService, toasts } = await fresh()
    await expect(getSpellService('en-US').check(['teh'])).rejects.toThrow()
    // Back online: the next check downloads it.
    expect([...(await getSpellService('en-US').check(['teh', 'cat']))]).toEqual(['teh'])
    expect(toasts()).toEqual([OFFLINE])
  })

  it('says it once however many checks fail while offline', async () => {
    failures = 3
    const { getSpellService, toasts } = await fresh()
    for (let i = 0; i < 3; i++)
      await expect(getSpellService('en-US').check(['teh'])).rejects.toThrow()
    expect(toasts()).toEqual([OFFLINE])
    expect([...(await getSpellService('en-US').check(['teh']))]).toEqual(['teh'])
  })
})

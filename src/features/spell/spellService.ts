/**
 * The spell checker the editor talks to: an English (US) Hunspell dictionary in a Web Worker.
 * The dictionary (~550 KB) downloads the first time spell check is turned on.
 */
import enAuAff from '../../../node_modules/dictionary-en-au/index.aff?url'
import enAuDic from '../../../node_modules/dictionary-en-au/index.dic?url'
import enCaAff from '../../../node_modules/dictionary-en-ca/index.aff?url'
import enCaDic from '../../../node_modules/dictionary-en-ca/index.dic?url'
import enGbAff from '../../../node_modules/dictionary-en-gb/index.aff?url'
import enGbDic from '../../../node_modules/dictionary-en-gb/index.dic?url'
import enAff from '../../../node_modules/dictionary-en/index.aff?url'
import enDic from '../../../node_modules/dictionary-en/index.dic?url'
import esAff from '../../../node_modules/dictionary-es/index.aff?url'
import esDic from '../../../node_modules/dictionary-es/index.dic?url'
import { toast } from '../../ui/toast'
import type { SpellLanguage } from './languages'
import type { SpellRequest } from './spellWorker'
import { personalWords, rememberWords } from './personalDictionary'

/** Each dictionary's files; only the chosen language's are ever downloaded. */
const FILES: Record<SpellLanguage, { aff: string; dic: string }> = {
  'en-US': { aff: enAff, dic: enDic },
  'en-GB': { aff: enGbAff, dic: enGbDic },
  'en-AU': { aff: enAuAff, dic: enAuDic },
  'en-CA': { aff: enCaAff, dic: enCaDic },
  es: { aff: esAff, dic: esDic },
}

export interface SpellService {
  /** Which of these words are misspelled. */
  check(words: string[]): Promise<Set<string>>
  suggest(word: string): Promise<string[]>
  /** Remember a word as spelled right, here and next time. */
  add(word: string): void
}

type Strip<T> = T extends unknown ? Omit<T, 'id'> : never

function workerService(lang: SpellLanguage): SpellService {
  const worker = new Worker(new URL('./spellWorker.ts', import.meta.url), { type: 'module' })
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>()
  let next = 1
  worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
    const p = pending.get(e.data.id)
    pending.delete(e.data.id)
    if (e.data.error) p?.reject(new Error(e.data.error))
    else p?.resolve(e.data.result)
  }
  const ask = <T>(req: Strip<SpellRequest>): Promise<T> =>
    new Promise((resolve, reject) => {
      const id = next++
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      worker.postMessage({ ...req, id })
    })
  // The dictionary downloads the first time it's needed. If that fails (offline), the next check
  // tries again, and the person hears why once.
  let ready: Promise<unknown> | null = null
  let told = false
  const whenReady = () =>
    (ready ??= ask<boolean>({
      type: 'init',
      aff: new URL(FILES[lang].aff, location.href).href,
      dic: new URL(FILES[lang].dic, location.href).href,
      personal: personalWords(),
    }).catch((e: unknown) => {
      ready = null
      if (!told)
        toast(
          'Spell check needs a connection the first time — it’ll start when you’re back online.',
          { tone: 'warn' },
        )
      told = true
      throw e
    }))
  return {
    check: async (words) => {
      await whenReady()
      return new Set(await ask<string[]>({ type: 'check', words }))
    },
    suggest: async (word) => {
      await whenReady()
      return ask<string[]>({ type: 'suggest', word })
    },
    add: (word) => {
      // Kept for the next download too, if the dictionary isn't here yet.
      rememberWords([word])
      void whenReady()
        .then(() => ask({ type: 'add', word }))
        .catch(() => undefined)
    },
  }
}

const services = new Map<SpellLanguage, SpellService>()
let override: ((lang: SpellLanguage) => SpellService) | null = null
const listeners = new Set<() => void>()

/** Hear when words are added to the dictionary (an open note, to look again); returns "stop". */
export function onWordsAdded(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Words were just added: every open note looks again, so they're unmarked everywhere at once. */
export function wordsAdded(): void {
  for (const listener of listeners) listener()
}

/** Words added from elsewhere (a restored backup): the checkers already running learn them too. */
export function teachWords(words: string[]): void {
  for (const service of services.values()) for (const w of words) service.add(w)
  wordsAdded()
}

/** The checker for a language: one background worker per language used. */
export function getSpellService(lang: SpellLanguage = 'en-US'): SpellService {
  if (override) return override(lang)
  let service = services.get(lang)
  if (!service) {
    service = workerService(lang)
    services.set(lang, service)
  }
  return service
}

export function setSpellServiceForTests(
  s: SpellService | ((lang: SpellLanguage) => SpellService) | null,
): void {
  override = s === null ? null : typeof s === 'function' ? s : () => s
}

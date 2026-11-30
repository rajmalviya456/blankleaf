/**
 * Voice typing with the browser's speech recognition. Nothing about it appears in browsers that
 * don't support it. Browsers may send speech to their own service to transcribe it, so the first
 * use asks first (see VoiceConsentDialog). Blankleaf itself never receives any audio.
 * The listening itself (dictation.ts) downloads the first time voice typing starts.
 */
import type { EditorView } from '@codemirror/view'
import { createStore } from 'zustand/vanilla'
import { toast } from '../../ui/toast'
import { getActiveView } from '../editor/activeView'

interface RecognitionEvent {
  resultIndex: number
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>
}
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: RecognitionEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
type RecognitionClass = new () => Recognition

export const recognitionClass = (): RecognitionClass | undefined => {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionClass
    webkitSpeechRecognition?: RecognitionClass
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export const UNAVAILABLE_KEY = 'blankleaf:voice-unavailable'

function remembered(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'yes'
  } catch {
    return false
  }
}

export function remember(key: string): void {
  try {
    localStorage.setItem(key, 'yes')
  } catch {
    // Private browsing: it simply asks or tries again next time.
  }
}

/** The browser's brand names, where it reports them (Chromium-based browsers do). */
export const browserBrands = () =>
  (
    navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }
  ).userAgentData?.brands.map((b) => b.brand)

export const hasSpeechService = (brands: string[]) =>
  brands.some((b) => b === 'Google Chrome' || b === 'Microsoft Edge')

/**
 * Brave, Vivaldi, Opera and other Chromium browsers include the speech feature, but only Chrome
 * and Edge come with the service behind it: elsewhere every attempt fails with a network error.
 */
export function isVoiceSupported(): boolean {
  if (!recognitionClass() || remembered(UNAVAILABLE_KEY)) return false
  const brands = browserBrands()
  return !brands || hasSpeechService(brands)
}

export const voiceStore = createStore<{
  listening: boolean
  /** The note being dictated into (its pane shows the voice typing bubble). */
  noteId: string | null
  /** Words still being recognised, shown but not yet typed. */
  interim: string
  consentOpen: boolean
}>()(() => ({ listening: false, noteId: null, interim: '', consentOpen: false }))

const CONSENT_KEY = 'blankleaf:voice-consent'

let engine: typeof import('./dictation') | null = null

/** Listen into `view`; the listening code downloads the first time. */
async function startIn(view: EditorView) {
  try {
    engine ??= await import('./dictation')
  } catch (e) {
    console.error('Blankleaf: couldn’t load voice typing', e)
    toast('Voice typing couldn’t start. Check your connection, then try again.', { tone: 'warn' })
    return
  }
  engine.start(view)
}

/** Stop listening, typing the words still being heard. */
export const stopVoice = () => engine?.stopVoice()

/** Start or stop. The first start asks for consent instead. */
export function toggleVoice(view: EditorView | null): void {
  if (voiceStore.getState().listening) return stopVoice()
  if (!view) return
  if (remembered(CONSENT_KEY)) void startIn(view)
  else voiceStore.setState({ consentOpen: true })
}

export function acceptVoiceConsent(): void {
  remember(CONSENT_KEY)
  voiceStore.setState({ consentOpen: false })
  const view = getActiveView()
  if (view) void startIn(view)
}

import type { Platform } from './platform'

/**
 * A keyboard shortcut matched on the physical key (`KeyboardEvent.code`), so it works on
 * any keyboard layout.
 *  - `mod`  = ⌘ on macOS, Ctrl elsewhere.
 *  - `mod2` = ⌃⌥ (Control+Option) on macOS, Alt elsewhere. Plain Option is never used on
 *    a Mac because it types characters ([, ], |, @ …); Ctrl+Alt elsewhere is AltGr and is
 *    never matched for the same reason.
 */
export interface Shortcut {
  code: string
  mod?: boolean
  mod2?: boolean
  shift?: boolean
  /** The key on a Mac, where it's another one there (as CodeMirror's `mac`). */
  mac?: Pick<Shortcut, 'code' | 'mod' | 'mod2' | 'shift'>
  /** Only active in the installed app window, where the browser doesn't own the key. */
  standaloneOnly?: boolean
  /** Left to the editor while typing in a code note (Cmd/Ctrl+/ comments a line there). */
  yieldsToCode?: boolean
  /** Left to the editor while typing in a Markdown note (Cmd/Ctrl+B bolds there). */
  yieldsToMarkdown?: boolean
}

type KeyLike = Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> &
  Partial<Pick<KeyboardEvent, 'key'>>

const PUNCT: Record<string, string> = {
  Period: '.',
  Comma: ',',
  Slash: '/',
  BracketLeft: '[',
  BracketRight: ']',
}

/** The character a shortcut's key should type, for layout-aware matching (letters, punctuation). */
function expectedChar(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase()
  return PUNCT[code] ?? null
}

/** Signs that shortcuts are defined by: a key that types one of them is that sign's key. */
const SIGNS = Object.values(PUNCT)

/**
 * Does this key event press the shortcut's key? When the event types a plain printable
 * character, the character decides (so on Dvorak, Cmd+V stays paste and the key that types
 * "b" is Cmd+B). When the character is composed or absent (Option on a Mac, digits, F-keys),
 * the physical key decides.
 *
 * `byPlace`: a punctuation key also counts when the layout types another sign there, one no
 * shortcut uses (German + and French $ where US keyboards have ]). Only for Alt (⌃⌥) shortcuts:
 * with Ctrl or ⌘ the character decides, as the browser's own keys do (German Ctrl+- zooms out,
 * on the key US keyboards have / on).
 */
function sameKey(e: KeyLike, code: string, byPlace = false): boolean {
  const want = expectedChar(code)
  const key = e.key ?? ''
  if (want && key.length === 1 && /[\x21-\x7e]/.test(key)) {
    if (key.toLowerCase() === want) return true
    return (
      byPlace && code in PUNCT && e.code === code && !/[\da-z]/i.test(key) && !SIGNS.includes(key)
    )
  }
  return e.code === code
}

/** The shortcut's key on this platform. */
const keyOn = (s: Shortcut, p: Platform) => (p === 'mac' && s.mac) || s

export function matchShortcut(e: KeyLike, shortcut: Shortcut, p: Platform): boolean {
  const s = keyOn(shortcut, p)
  const byPlace = Boolean(s.mod2) && !s.mod
  if (!sameKey(e, s.code, byPlace) || e.shiftKey !== Boolean(s.shift)) return false
  const mod = Boolean(s.mod)
  const mod2 = Boolean(s.mod2)
  if (p === 'mac') {
    return e.metaKey === mod && e.ctrlKey === mod2 && e.altKey === mod2
  }
  return !e.metaKey && e.ctrlKey === mod && e.altKey === mod2
}

/**
 * Any of the browser's keys for printing the page: Ctrl/⌘+P, also with Shift or Alt (Option).
 * Ctrl+Shift+P and ⌥⌘P print through the system's own dialog. Away from a Mac, Ctrl+Alt is
 * AltGr: when it types a character on that key, it's typing, not printing.
 */
export function isPrintKey(e: KeyLike, p: Platform): boolean {
  if (!sameKey(e, 'KeyP')) return false
  if (p === 'mac') return e.metaKey && !e.ctrlKey
  return e.ctrlKey && !e.metaKey && (!e.altKey || (e.key ?? 'p').toLowerCase() === 'p')
}

const KEY_LABELS: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Escape: 'Esc',
  Enter: 'Enter',
  Space: 'Space',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
}

function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  return KEY_LABELS[code] ?? code
}

export function formatShortcut(shortcut: Shortcut, p: Platform): string {
  const s = keyOn(shortcut, p)
  const key = keyLabel(s.code)
  if (p === 'mac') {
    return `${s.mod2 ? '⌃⌥' : ''}${s.mod ? '⌘' : ''}${s.shift ? '⇧' : ''}${key}`
  }
  const parts: string[] = []
  if (s.mod) parts.push('Ctrl')
  if (s.mod2) parts.push('Alt')
  if (s.shift) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}

/** Running as an installed app, where the browser has no tabs of its own to keep keys for. */
export function isStandalone(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  )
}

import type { Settings } from '../domain/types'
import { ACCENT_TINT, accentShade } from './color'

export type ThemePref = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const THEME_KEY = 'blankleaf:theme'

/** The theme last chosen in this browser, as saved for the first paint. */
export function savedTheme(): ThemePref | null {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return v === 'light' || v === 'dark' || v === 'system' ? v : null
  } catch {
    return null
  }
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): Theme {
  if (pref === 'system') return systemDark ? 'dark' : 'light'
  return pref
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
}

const DARK_QUERY = '(prefers-color-scheme: dark)'

export function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
}

/** Subscribe to OS theme changes. Returns an unsubscribe function. */
export function onSystemThemeChange(cb: (dark: boolean) => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const mql = window.matchMedia(DARK_QUERY)
  const handler = (e: MediaQueryListEvent) => cb(e.matches)
  mql.addEventListener('change', handler)
  return () => mql.removeEventListener('change', handler)
}

/** Cycle order for the ◐ toggle: system → light → dark → system. */
export function nextThemePref(pref: ThemePref): ThemePref {
  return pref === 'system' ? 'light' : pref === 'light' ? 'dark' : 'system'
}

const HEX = /^#[0-9a-f]{6}$/i

/** Interface size M, in px: the size the interface's own text sizes are written for. */
const UI_FONT_M = 13

/** Push appearance settings onto <html>: theme attribute plus CSS variables. */
/** Browser bar colour per theme (matches --bg). */
export const THEME_COLOR = { light: '#ffffff', dark: '#111318' } as const

/** `persist: false` shows the settings without saving the theme (the share-link view). */
export function applySettingsToDocument(s: Settings, systemDark: boolean, persist = true): void {
  const root = document.documentElement
  const theme = resolveTheme(s.theme, systemDark)
  applyTheme(theme)
  // index.html reads this before anything loads, so the first paint has the right colours.
  try {
    if (persist) localStorage.setItem(THEME_KEY, s.theme)
  } catch {
    // Private browsing: the system theme is used for the first paint instead.
  }
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLOR[theme])
  root.style.setProperty('--editor-font-size', `${s.editorFontSize}px`)
  root.style.setProperty('--editor-line-height', String(s.lineHeight))
  root.style.setProperty('--ui-font-size', `${s.uiFontSize}px`)
  // Text with a size of its own (text-ui-* in index.css) is that size at M, times this.
  root.style.setProperty('--ui-scale', String(s.uiFontSize / UI_FONT_M))
  // The chosen colour in each theme's shade, darker or lighter for text and buttons to read. The
  // stylesheet picks the one for the theme on screen, and the light one on paper (index.css).
  for (const t of ['light', 'dark'] as const) {
    if (HEX.test(s.accent)) {
      const accent = accentShade(s.accent.toLowerCase(), t)
      root.style.setProperty(`--accent-${t}`, accent)
      root.style.setProperty(`--accent-soft-${t}`, `${accent}${ACCENT_TINT}`)
    } else {
      root.style.removeProperty(`--accent-${t}`)
      root.style.removeProperty(`--accent-soft-${t}`)
    }
  }
}

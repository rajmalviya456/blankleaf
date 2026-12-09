/** Live media-query hooks for the phone layout and touch-only fixes. */
import { useSyncExternalStore } from 'react'

export const PHONE_QUERY = '(max-width: 639px)'
/** Any touch screen, even beside a trackpad or mouse (a touch laptop): fingers can't hover. */
export const TOUCH_QUERY = '(any-pointer: coarse)'
export const WIDE_QUERY = '(min-width: 900px)'
/** A mouse or trackpad is there, even beside a touch screen. */
export const FINE_POINTER_QUERY = '(any-pointer: fine)'

/** Whether `query` matches right now, read once outside React; false where matchMedia is missing. */
export const matchesNow = (query: string): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(query).matches

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window.matchMedia !== 'function') return () => {}
      const mql = window.matchMedia(query)
      mql.addEventListener('change', cb)
      return () => mql.removeEventListener('change', cb)
    },
    () => matchesNow(query),
    () => false,
  )
}

/** Portrait phone: the phone layout applies. */
export const useIsPhone = (): boolean => useMedia(PHONE_QUERY)
/** A touch screen (any layout): no hover, long-press instead of right-click, bigger targets. */
export const useIsTouch = (): boolean => useMedia(TOUCH_QUERY)

/** Room for two notes side by side. */
export const useIsWide = () => useMedia(WIDE_QUERY)
/** The same, read once, outside React (the store's tab navigation). */
export const isWideNow = (): boolean => matchesNow(WIDE_QUERY)
/** Portrait phone, read once outside React. */
export const isPhoneNow = (): boolean => matchesNow(PHONE_QUERY)
/** A mouse or trackpad is there: focusing the note won't pop up an on-screen keyboard. */
export const finePointerNow = (): boolean => matchesNow(FINE_POINTER_QUERY)

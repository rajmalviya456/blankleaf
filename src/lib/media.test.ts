import { renderHook } from '@testing-library/react'
import { stubMedia } from '../../tests/media'
import {
  finePointerNow,
  isPhoneNow,
  isWideNow,
  matchesNow,
  PHONE_QUERY,
  TOUCH_QUERY,
  useIsPhone,
  useIsTouch,
} from './media'

let media: ReturnType<typeof stubMedia>

describe('the test browser', () => {
  // jsdom 31.2 answers media queries as a desktop with a mouse. Tests start with no screen
  // traits at all, as before, and opt in with stubMedia.
  it('matches no media query until a test stubs one', () => {
    expect(finePointerNow()).toBe(false)
    expect(matchesNow('(prefers-color-scheme: dark)')).toBe(false)
    expect(matchesNow('(prefers-color-scheme: light)')).toBe(false)
  })
})

describe('media hooks', () => {
  it('exposes the queries the design fixes', () => {
    expect(PHONE_QUERY).toBe('(max-width: 639px)')
    // Any touch screen, even one beside a trackpad or mouse (a touch laptop).
    expect(TOUCH_QUERY).toBe('(any-pointer: coarse)')
  })

  it('useIsPhone follows (max-width: 639px) live', () => {
    media = stubMedia({ phone: false })
    const { result } = renderHook(() => useIsPhone())
    expect(result.current).toBe(false)
    media.set({ phone: true })
    expect(result.current).toBe(true)
    media.set({ phone: false })
    expect(result.current).toBe(false)
  })

  it('useIsTouch follows (any-pointer: coarse)', () => {
    media = stubMedia({ touch: true })
    const { result } = renderHook(() => useIsTouch())
    expect(result.current).toBe(true)
    media.set({ touch: false })
    expect(result.current).toBe(false)
  })
})

describe('matchesNow', () => {
  const original = window.matchMedia
  afterEach(() => {
    window.matchMedia = original
  })

  it('reads the query once', () => {
    media = stubMedia({ phone: true, wide: false })
    expect(matchesNow(PHONE_QUERY)).toBe(true)
    expect(isPhoneNow()).toBe(true)
    expect(isWideNow()).toBe(false)
    media.set({ phone: false, wide: true })
    expect(isPhoneNow()).toBe(false)
    expect(isWideNow()).toBe(true)
  })

  it('asks for any fine pointer', () => {
    const asked: string[] = []
    window.matchMedia = ((q: string) => {
      asked.push(q)
      return { matches: true } as MediaQueryList
    }) as typeof window.matchMedia
    expect(finePointerNow()).toBe(true)
    expect(asked).toEqual(['(any-pointer: fine)'])
  })

  it('is false where matchMedia is missing', () => {
    // @ts-expect-error: old browsers and some test setups have none
    window.matchMedia = undefined
    expect(matchesNow(PHONE_QUERY)).toBe(false)
    expect(finePointerNow()).toBe(false)
  })
})

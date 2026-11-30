import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { calmDelay, useCalmValue } from './useCalmValue'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useCalmValue', () => {
  it('passes small text straight through', () => {
    const { result, rerender } = renderHook(({ v }) => useCalmValue(v), {
      initialProps: { v: 'a' },
    })
    rerender({ v: 'ab' })
    expect(result.current).toBe('ab')
  })

  it('holds large text until typing pauses', () => {
    const big = 'x'.repeat(100_000)
    const { result, rerender } = renderHook(({ v }) => useCalmValue(v), {
      initialProps: { v: big },
    })
    expect(result.current).toBe(big)
    for (let i = 1; i <= 5; i++) {
      rerender({ v: big + 'y'.repeat(i) })
      act(() => void vi.advanceTimersByTime(50))
    }
    expect(result.current).toBe(big)
    act(() => void vi.advanceTimersByTime(calmDelay(big.length)))
    expect(result.current).toBe(big + 'yyyyy')
  })

  it('keeps the text it showed when the text grows past the limit, until typing pauses', () => {
    const { result, rerender } = renderHook(({ v }) => useCalmValue(v), {
      initialProps: { v: 'a' },
    })
    rerender({ v: 'x'.repeat(19_999) })
    expect(result.current).toBe('x'.repeat(19_999))
    rerender({ v: 'x'.repeat(20_001) })
    // Not the text it started with ('a').
    expect(result.current.length).toBe(19_999)
    act(() => void vi.advanceTimersByTime(calmDelay(20_001)))
    expect(result.current.length).toBe(20_001)
  })

  it('can hold shorter text too, for something slower to draw', () => {
    const text = 'x'.repeat(5_000)
    const { result, rerender } = renderHook(({ v }) => useCalmValue(v, 4_000), {
      initialProps: { v: text },
    })
    rerender({ v: text + 'y' })
    expect(result.current).toBe(text)
    act(() => void vi.advanceTimersByTime(calmDelay(text.length + 1, 4_000)))
    expect(result.current).toBe(text + 'y')
    expect(calmDelay(3_999, 4_000)).toBe(0)
  })

  it('waits longer for bigger notes, within limits', () => {
    expect(calmDelay(1_000)).toBe(0)
    expect(calmDelay(50_000)).toBeGreaterThan(0)
    expect(calmDelay(250_000)).toBeGreaterThan(calmDelay(50_000))
    expect(calmDelay(5_000_000)).toBeLessThanOrEqual(800)
  })
})

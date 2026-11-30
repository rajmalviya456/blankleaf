import { describe, expect, it } from 'vitest'
import { addTag, normalizeTag } from './tags'

describe('normalizeTag', () => {
  it('turns down a tag of invisible marks only, which would show as a blank chip', () => {
    for (const mark of ['\u200B', '\u200E', '\u2060', '\uFEFF', '#\u200B', ' \u200B \u200D '])
      expect(normalizeTag(mark), JSON.stringify(mark)).toBe('')
    expect(addTag([], '\u200B')).toEqual([])
  })

  it('cuts a long tag between characters, never inside an emoji', () => {
    expect(normalizeTag('a'.repeat(28) + '👨‍👩‍👧')).toBe('a'.repeat(28))
    expect(normalizeTag('a'.repeat(26) + '🇯🇵 trip')).toBe('a'.repeat(26) + '🇯🇵')
    expect(normalizeTag('#work  notes')).toBe('work notes')
  })
})

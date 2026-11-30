import { afterEach, vi } from 'vitest'
import { lineColAt, selectionLabel, selectionStats, textStats, WORD_COUNT_LIMIT } from './textStats'

describe('textStats', () => {
  it('counts nothing in empty text', () => {
    expect(textStats('')).toEqual({ words: 0, chars: 0 })
  })

  it('counts words across spaces and newlines', () => {
    expect(textStats('hello  world\nfoo')).toEqual({ words: 3, chars: 16 })
    expect(textStats('  \n\t ')).toEqual({ words: 0, chars: 5 })
  })

  it('counts an emoji or accented letter as one character, as people see it', () => {
    expect(textStats('hi 👋🏽').chars).toBe(4)
    expect(textStats('👨‍👩‍👧').chars).toBe(1)
    expect(textStats('cafe\u0301').chars).toBe(4)
    expect(textStats('नमस्ते').chars).toBe(3)
  })

  it('counts the words of languages written without spaces', () => {
    expect(textStats('今日は晴れです。明日は雨です。').words).toBeGreaterThan(2)
    expect(textStats('今天天气很好。明天下雨。').words).toBeGreaterThan(2)
    expect(textStats('วันนี้อากาศดี พรุ่งนี้ฝนตก').words).toBeGreaterThan(2)
  })

  it('doesn’t count Markdown’s marks as words', () => {
    expect(textStats('# Title\n\n- first item').words).toBe(3)
    expect(textStats('1. one\n2) two\n   10. ten').words).toBe(3)
    expect(textStats('- [x] done\n- [ ] to do\n* [X] also done').words).toBe(5)
    expect(textStats('> quoted text\n> > - [x] deep').words).toBe(3)
    expect(textStats('one\n\n---\n***\n___\n- - -\n\ntwo').words).toBe(2)
    expect(textStats('| a | b |\n|---|:-:|\n| c | d |').words).toBe(4)
    expect(textStats('Read [the docs](https://example.com/docs/a_b) now.').words).toBe(4)
    expect(textStats('**bold**, _italic_ and #tags').words).toBe(4)
  })

  // The same count, whichever way it's worked out: plain ASCII text skips the slower segmenting.
  it('counts plain ASCII text as Intl.Segmenter does', () => {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
    const byIntl = (s: string) => [...segmenter.segment(s)].filter((w) => w.isWordLike).length
    const samples = [
      "don't can't 'tis rock'n'roll o'clock goin'",
      'e.g. i.e. U.S. a.m. example.com node.js v1.2.3 3.14 1,000 1;2 10:30 a:b',
      'foo-bar a/b user@example.com C++ C# 50% $5 (word) [x] {y} <z> a..b a.1 1.a',
      'snake_case __init__ _a_ a_.b 1_.2 3rd 2nd x2 0x1F',
      '"quoted" `code` ~strike~ ^up^ =eq= +plus+ |pipe| \\back\\ !bang! ?q?',
      Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join(''),
      Array.from({ length: 95 }, (_, i) => `a${String.fromCharCode(32 + i)}b`).join(' '),
      Array.from({ length: 95 }, (_, i) => `1${String.fromCharCode(32 + i)}2`).join(' '),
    ]
    for (const s of samples) expect(textStats(s).words, s).toBe(byIntl(s))
  })

  describe('without Intl.Segmenter (older browsers)', () => {
    const segmenter = Object.getOwnPropertyDescriptor(Intl, 'Segmenter')!
    afterEach(() => {
      Object.defineProperty(Intl, 'Segmenter', segmenter)
      vi.resetModules()
    })

    it('counts runs between spaces that hold a letter or number, still leaving out Markdown’s marks', async () => {
      Reflect.deleteProperty(Intl, 'Segmenter')
      vi.resetModules()
      const fresh = await import('./textStats')
      expect(fresh.textStats('hello  world\nfoo').words).toBe(3)
      expect(fresh.textStats('# Title\n\n- first item').words).toBe(3)
      expect(fresh.textStats('1. one\n- [x] two\n> three — 3').words).toBe(4)
    })
  })
})

describe('selectionStats', () => {
  it('counts every range of a selection, not just the main one', () => {
    expect(
      selectionStats('alpha beta gamma', [
        [0, 5],
        [11, 16],
      ]),
    ).toEqual({ words: 2, chars: 10 })
    expect(selectionStats('alpha beta', [[10, 6]])).toEqual({ words: 1, chars: 4 })
  })

  it('is null when nothing is selected', () => {
    expect(selectionStats('alpha', [[2, 2]])).toBeNull()
    expect(selectionStats('alpha', [])).toBeNull()
  })

  it('above the size limit, counts characters only (as the total does), so selecting stays quick', () => {
    const text = 'word '.repeat(420_000)
    expect(text.length).toBeGreaterThan(WORD_COUNT_LIMIT)
    const all = selectionStats(text, [[0, text.length]])
    expect(all).toEqual({ words: null, chars: 2_100_000 })
    expect(selectionLabel(all!)).toBe('2,100,000 chars selected')
    expect(selectionStats(text, [[0, 4]])).toEqual({ words: 1, chars: 4 })
  })

  it('says one word and one char, not one words', () => {
    expect(selectionLabel({ words: 1, chars: 1 })).toBe('1 word, 1 char selected')
    expect(selectionLabel({ words: 1234, chars: 5678 })).toBe('1,234 words, 5,678 chars selected')
  })
})

describe('lineColAt', () => {
  it('returns 1-based line and column for an offset', () => {
    expect(lineColAt('', 0)).toEqual({ line: 1, col: 1 })
    expect(lineColAt('ab\ncd', 0)).toEqual({ line: 1, col: 1 })
    expect(lineColAt('ab\ncd', 2)).toEqual({ line: 1, col: 3 })
    expect(lineColAt('ab\ncd', 3)).toEqual({ line: 2, col: 1 })
    expect(lineColAt('ab\ncd', 5)).toEqual({ line: 2, col: 3 })
  })

  it('clamps offsets beyond the text', () => {
    expect(lineColAt('ab', 99)).toEqual({ line: 1, col: 3 })
  })
})

import { describe, expect, it } from 'vitest'
import { startsInFence, wordsToCheck } from './words'

const words = (text: string) => wordsToCheck(text, 0).map((w) => w.word)

describe('wordsToCheck', () => {
  it('finds words and where they are', () => {
    expect(wordsToCheck('Teh cat sat', 10)).toEqual([
      { word: 'Teh', from: 10, to: 13 },
      { word: 'cat', from: 14, to: 17 },
      { word: 'sat', from: 18, to: 21 },
    ])
  })

  it('keeps apostrophes inside words', () => {
    expect(words("don't it’s rock'n'roll")).toEqual(["don't", 'it’s', "rock'n'roll"])
  })

  it('handles accented letters', () => {
    expect(words('café naïve')).toEqual(['café', 'naïve'])
  })

  it('skips code, links, addresses and Markdown link targets', () => {
    const text = [
      'Use `npm instal` here.',
      '```js',
      'cnst x = 1',
      '```',
      'See https://exmaple.com/pathh and mail me@exmaple.com',
      'A [lnk text](https://exmaple.com) and [[Nte title]].',
    ].join('\n')
    expect(words(text)).toEqual(['Use', 'here', 'See', 'and', 'mail', 'lnk', 'text', 'and'])
  })

  it('skips words with digits, ALL-CAPS acronyms and camelCase names', () => {
    expect(words('v2 COVID HTML useState iPhone ok')).toEqual(['ok'])
  })

  it('skips one-letter words', () => {
    expect(words('a I x go')).toEqual(['go'])
  })

  it('skips math, like code, but not prices', () => {
    expect(wordsToCheck('$$\\frac{a}{b}$$', 0)).toEqual([])
    expect(words('Area $\\pi r^2$ and\n$$\n\\sqrt{xy}\n$$\ndone')).toEqual(['Area', 'and', 'done'])
    expect(words('It costs $5, not teh $10')).toEqual(['It', 'costs', 'not', 'teh'])
    // Dollars in code are code.
    expect(words('`$$` and teh $$xyz$$')).toEqual(['and', 'teh'])
  })

  it('leaves alone words in scripts no dictionary here is written in', () => {
    expect(wordsToCheck('Привет мир', 0)).toEqual([])
    expect(wordsToCheck('Καλημέρα', 0)).toEqual([])
    expect(words('გამარჯობა 你好 Hello wrld')).toEqual(['Hello', 'wrld'])
    // English among Japanese, with no spaces, is still checked.
    expect(words('これはHeloです')).toEqual(['Helo'])
  })

  it('checks _emphasis_ and __strong__, but not names joined by underscores', () => {
    expect(words('_recieve_')).toEqual(['recieve'])
    expect(words('I _recieve_ it, __definately__')).toEqual(['recieve', 'it', 'definately'])
    expect(words('user_name snake_case_id')).toEqual([])
  })

  it('takes pre-, de- and un- before a hyphen as part of the word, and checks the rest', () => {
    expect(words('pre-war de-icing un-American pre-exsiting')).toEqual([
      'war',
      'icing',
      'American',
      'exsiting',
    ])
  })
})

describe('wordsToCheck on part of a note', () => {
  it('knows when the part starts inside a code block', () => {
    expect(wordsToCheck('cnst x = 1\n```\nafter the code', 0, true).map((w) => w.word)).toEqual([
      'after',
      'the',
      'code',
    ])
  })

  it('handles a big note with many links quickly', () => {
    const text = 'Some wordz and [[a link]] here. '.repeat(10_000)
    const start = performance.now()
    const found = wordsToCheck(text, 0)
    expect(found.length).toBe(40_000)
    expect(performance.now() - start).toBeLessThan(400)
  })
})

describe('startsInFence', () => {
  it('counts the code fences before a position', () => {
    const text = 'a\n```\ncode\n```\nb\n~~~\nmore'
    expect(startsInFence(text, text.indexOf('code'))).toBe(true)
    expect(startsInFence(text, text.indexOf('b'))).toBe(false)
    expect(startsInFence(text, text.indexOf('more'))).toBe(true)
  })
})

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { textStats } from '../lib/textStats'
import { readability, syllables } from './readability'

describe('syllables', () => {
  it.each([
    ['cat', 1],
    ['table', 2],
    ['make', 1],
    ['beautiful', 3],
    ['readability', 5],
    ['the', 1],
  ])('%s has %i', (word, n) => {
    expect(syllables(word)).toBe(n)
  })
})

describe('readability', () => {
  // A long note uses the same words again and again: scoring it stays quick.
  it('works out each different word once, however often it’s used', () => {
    const accents = vi.spyOn(String.prototype, 'normalize')
    onTestFinished(() => accents.mockRestore())
    const r = readability('The café is open. Is the café open? '.repeat(10_000))
    expect(r).toMatchObject({ words: 80_000, sentences: 20_000 })
    expect(r.overused).toEqual([
      { word: 'café', count: 20_000 },
      { word: 'open', count: 20_000 },
    ])
    // Each word's letters are looked at the first time it's seen (and "The" as "the").
    expect(accents.mock.calls.length).toBeLessThan(20)
  })

  it('rates short plain sentences as easy', () => {
    const r = readability('The cat sat on the mat. It was warm. We had tea.')
    expect(r.sentences).toBe(3)
    expect(r.words).toBe(12)
    expect(r.grade).toBeLessThan(3)
    expect(r.label).toBe('Easy')
  })

  it('rates long, many-syllable sentences as hard', () => {
    const r = readability(
      'Notwithstanding considerable organizational complexity, the administration consistently prioritized institutional accountability, comprehensive documentation and interdepartmental communication throughout the implementation.',
    )
    expect(r.grade).toBeGreaterThan(16)
    expect(r.label).toMatch(/hard/i)
  })

  it('finds sentences over 25 words, with their place in the note', () => {
    const long = Array.from({ length: 30 }, (_, i) => `word${'s'.repeat(i % 3)}`).join(' ') + '.'
    const text = `Short one. ${long} Another short one.`
    const r = readability(text)
    expect(r.longSentences).toHaveLength(1)
    const [s] = r.longSentences
    expect(text.slice(s.from, s.to)).toBe(long)
  })

  it('lists overused words, not common little words', () => {
    const r = readability(
      'Really this is really good. The plan is really simple. Really, the plan works. The plan is fine.',
    )
    expect(r.overused.map((o) => o.word)).toEqual(['really', 'plan'])
    expect(r.overused[0].count).toBe(4)
  })

  it('ignores code blocks, inline code and Markdown marks, and splits at headings and list items', () => {
    const r = readability(
      '# Title\n\n- first item\n- second item\n\n```js\nconst x = 1; const y = 2\n```\nUse `npm test` now.',
    )
    expect(r.sentences).toBe(4)
    expect(r.words).toBe(7)
  })

  it('handles empty text', () => {
    expect(readability('')).toMatchObject({ words: 0, sentences: 0, grade: 0, label: '' })
  })

  it('leaves every line of a code block out, not just the first', () => {
    const code = '```\nconst alpha = beta gamma\nreturn delta epsilon zeta\nlet eta theta\n```'
    expect(readability(`Short one.\n\n${code}`).words).toBe(2)
  })

  it('counts words as the status bar does: numbers too, and Markdown’s marks not', () => {
    for (const text of [
      'I have 3 cats and 12 dogs.',
      '# Title\n\n- first item\n- [x] done\n1. one\n\n> 2. quoted item\n\n| a | b |\n|---|---|',
      'It’s naïve, e.g. in the U.S. — isn’t it?',
    ])
      expect(readability(text).words, text).toBe(textStats(text).words)
  })
})

describe('where sentences end', () => {
  it.each([
    ['He said, "I am done." Then he left.'],
    ['He said, “I am done.” Then he left.'],
    ['It rained (as it does.) Then it stopped.'],
    ['She asked, ‘Are you sure?’ He was.'],
  ])('a stop inside closing quotes or brackets still ends one: %s', (text) => {
    expect(readability(text).sentences).toBe(2)
  })

  it('a link’s final stop ends its sentence', () => {
    expect(readability('More at https://example.com. Then read the docs.').sentences).toBe(2)
    expect(readability('See www.example.com/docs! It helps.').sentences).toBe(2)
  })

  it('a heading is a sentence of its own, with or without a blank line under it', () => {
    expect(readability('# A heading\nThe first sentence.').sentences).toBe(2)
    expect(readability('A title\n=======\nThe first sentence.').sentences).toBe(2)
  })

  it('each table row is a sentence of its own', () => {
    expect(
      readability('| Name | Age |\n| --- | --- |\n| Ann | ten |\n| Bob | nine |').sentences,
    ).toBe(3)
    expect(readability('Name | Age\n--- | ---\nAnn | ten').sentences).toBe(2)
  })

  it('list items are sentences of their own, however they’re indented', () => {
    expect(readability('- one\n\t- two\n\t\t- three\n      - four\n1. five').sentences).toBe(5)
  })

  it.each([
    ['Dr. Smith arrived at noon. He left.', 2],
    ['We met Mr. and Mrs. Jones in the U.S. last year.', 1],
    ['Ms. Lee and Prof. Ito met at St. Mary’s.', 1],
    ['Bring fruit, e.g. apples, i.e. something sweet.', 1],
    ['It was Smith vs. Jones at 9 a.m. on Monday.', 1],
    ['J. R. R. Tolkien met Martin Luther King Jr. once.', 1],
    ['We bought pens, paper, etc. and went home.', 1],
    // Before a capital, these end the sentence too.
    ['We bought pens, paper, etc. Then we went home.', 2],
    ['She moved to the U.K. It rained.', 2],
    ['So did I. Then we left.', 2],
  ])('an abbreviation’s stop doesn’t end a sentence: %s', (text, n) => {
    expect(readability(text).sentences).toBe(n)
  })

  it('the lines of a quote are one paragraph', () => {
    expect(readability('> This is a quote\n> that goes on here.').sentences).toBe(1)
    expect(readability('Before it\n> A quote.\n>\n> Another paragraph.').sentences).toBe(3)
  })
})

describe('other languages', () => {
  it('counts accented letters properly', () => {
    expect(syllables('café')).toBe(2)
  })

  it('gives a grade only for English, but still counts words and sentences', () => {
    const es = readability('La casa es muy bonita. Vamos a la playa mañana por la tarde.')
    expect(es.english).toBe(false)
    expect(es.words).toBe(13)
    expect(es.sentences).toBe(2)
    expect(readability('The cat sat on the mat. It was a sunny day.').english).toBe(true)
    expect(readability('Привет, как дела? Всё хорошо.').english).toBe(false)
  })

  it('ends sentences at Chinese and Japanese full stops', () => {
    expect(readability('今日は晴れです。明日は雨です。').sentences).toBe(2)
    expect(readability('「今日は晴れです。」明日は雨です。').sentences).toBe(2)
  })

  it('counts the words of languages written without spaces, as the status bar does', () => {
    for (const text of ['今日は晴れです。明日は雨です。', '今天天气很好。明天下雨。'])
      expect(readability(text).words, text).toBe(textStats(text).words)
    expect(readability('今日は晴れです。').words).toBeGreaterThan(1)
  })
})

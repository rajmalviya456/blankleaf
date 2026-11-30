import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createChecker } from './checker'
import { wordsToCheck } from './words'

const file = (name: string) => readFileSync(resolve('node_modules/dictionary-en', name), 'utf8')
const aff = file('index.aff')
const dic = file('index.dic')
const checker = createChecker(aff, dic, ['Blankleaf'])

describe('English spell checker', () => {
  it('knows common words, plurals, tenses and capitalised words', () => {
    for (const w of ['the', 'The', 'notes', 'walked', 'happily', "don't", 'don’t'])
      expect(checker.correct(w), w).toBe(true)
  })

  it('flags misspellings and suggests fixes', () => {
    expect(checker.correct('teh')).toBe(false)
    expect(checker.suggest('teh')).toContain('the')
    expect(checker.suggest('recieve')[0]).toBe('receive')
  })

  it('keeps suggestions short', () => {
    expect(checker.suggest('aple').length).toBeLessThanOrEqual(5)
  })

  it('knows words added to the personal dictionary', () => {
    expect(checker.correct('Blankleaf')).toBe(true)
    expect(checker.correct('Zorbex')).toBe(false)
    checker.add('Zorbex')
    expect(checker.correct('Zorbex')).toBe(true)
  })

  it('knows an added word’s possessive, and an added word typed with ’ after a reload', () => {
    expect(createChecker(aff, dic, ['Zorbex’s']).correct('Zorbex’s')).toBe(true)
    const added = createChecker(aff, dic, ['Zorbex'])
    for (const w of ['Zorbex’s', "Zorbex's", 'Blankleaf’s', 'Sarah’s'])
      expect(added.correct(w), w).toBe(true)
    added.add('Quoxil')
    expect(added.correct('Quoxil’s')).toBe(true)
  })

  it('knows words with a prefix and a hyphen', () => {
    const text = 'pre-existing pre-order pre-war de-icing un-American'
    expect(wordsToCheck(text, 0).filter((w) => !checker.correct(w.word))).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { paletteScore } from './paletteScore'

const rank = (search: string, items: [string, string[]?][]) =>
  items
    .map(([value, keywords]) => ({ value, score: paletteScore(value, search, keywords) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.value)

describe('palette ranking', () => {
  it('puts a word match ahead of letters scattered through a title', () => {
    expect(
      rank('spell', [
        ['New from template: Checklist template.checklist'],
        ['Toggle spell check view.spellcheck', ['spelling', 'typos']],
      ])[0],
    ).toBe('Toggle spell check view.spellcheck')
  })

  it('ranks the start of a title, then a word start, then anywhere', () => {
    expect(
      rank('zen', [['Citizen notes x'], ['Toggle zen mode view.zen'], ['Zen tips x']]),
    ).toEqual(['Zen tips x', 'Toggle zen mode view.zen', 'Citizen notes x'])
  })

  it('matches keywords, below title matches', () => {
    expect(
      rank('dictation', [
        ['Voice typing voice.toggle', ['dictate', 'dictation']],
        ['Dictation notes x'],
      ]),
    ).toEqual(['Dictation notes x', 'Voice typing voice.toggle'])
  })

  it('matches several words in any order', () => {
    expect(
      paletteScore('Download all notes as files (.zip) data.zip', 'zip notes'),
    ).toBeGreaterThan(0.5)
  })

  it('puts an exact title ahead of a longer one it starts', () => {
    expect(rank('java', [['JavaScript js'], ['Java java']])).toEqual(['Java java', 'JavaScript js'])
    expect(rank('r', [['Rust rs'], ['Ruby rb'], ['R r']])[0]).toBe('R r')
  })

  it('puts a whole word ahead of part of one', () => {
    expect(rank('c', [['CSS css'], ['C# cs'], ['C / C++ cpp']])[0]).toBe('C / C++ cpp')
    expect(rank('note', [['Notebook tips x'], ['New note note.new']])[0]).toBe('New note note.new')
  })

  it('puts words typed in order ahead of the same words reversed', () => {
    const kw = ['transform', 'convert', 'json', 'yaml']
    const items: [string, string[]][] = [
      ['JSON → YAML text.json.toYaml', kw],
      ['YAML → JSON text.yaml.toJson', kw],
    ]
    expect(rank('yaml to json', items)[0]).toBe('YAML → JSON text.yaml.toJson')
    expect(rank('yaml json', items)[0]).toBe('YAML → JSON text.yaml.toJson')
    expect(rank('json yaml', items)[0]).toBe('JSON → YAML text.json.toYaml')
    const zip = 'Download all notes as files (.zip) data.zip'
    expect(paletteScore(zip, 'notes zip')).toBeGreaterThan(paletteScore(zip, 'zip notes'))
  })

  it('puts words in the title ahead of words only in its keywords', () => {
    const kw = ['transform', 'convert', 'encode', 'decode', 'base64', 'url']
    expect(
      rank('decode url', [
        ['Base64 decode text.base64.decode', kw],
        ['URL decode text.url.decode', kw],
      ])[0],
    ).toBe('URL decode text.url.decode')
  })

  it('matches curly and straight quotes alike', () => {
    expect(paletteScore('What’s new app.whatsNew', "what's new")).toBe(1)
    expect(paletteScore("Don't forget x", 'don’t')).toBeGreaterThan(0.9)
    expect(paletteScore('“Quoted” title x', '"quoted"')).toBeGreaterThan(0.9)
  })

  it('still finds loose matches, last', () => {
    const loose = paletteScore('Toggle spell check view.spellcheck', 'tgsc')
    expect(loose).toBeGreaterThan(0)
    expect(loose).toBeLessThan(0.4)
  })

  it('shows everything for an empty search', () => {
    expect(paletteScore('Anything', '  ')).toBe(1)
  })
})

import { describe, expect, it } from 'vitest'
import { currentHeading, outline } from './outline'

describe('outline', () => {
  it('lists headings with their level and where they start', () => {
    const text = '# Title\n\nintro\n\n## Part one\ntext\n### Detail ##\n## Part two'
    expect(outline(text)).toEqual([
      { level: 1, text: 'Title', from: 0 },
      { level: 2, text: 'Part one', from: text.indexOf('## Part one') },
      { level: 3, text: 'Detail', from: text.indexOf('### Detail') },
      { level: 2, text: 'Part two', from: text.indexOf('## Part two') },
    ])
  })

  it('skips # lines inside code blocks', () => {
    const text = '# Real\n```sh\n# a comment\n```\n~~~\n# also code\n~~~\n## After'
    expect(outline(text).map((h) => h.text)).toEqual(['Real', 'After'])
  })

  it('doesn’t end a code block at a fence line with an info string', () => {
    expect(outline('```\ncode\n```js\n# not a heading\n```\n')).toEqual([])
  })

  it('ignores hashtags and #s without a space', () => {
    expect(outline('#tag\n#hashtag text\n####### seven\n  # indented')).toEqual([
      { level: 1, text: 'indented', from: '#tag\n#hashtag text\n####### seven\n'.length },
    ])
  })

  it('drops inline Markdown from heading text', () => {
    expect(outline('## **Bold** and `code` and [link](https://x)')[0].text).toBe(
      'Bold and code and link',
    )
  })

  it('returns nothing for text without headings', () => {
    expect(outline('just text')).toEqual([])
  })

  it('reads Windows line endings, with places as the editor counts them', () => {
    expect(outline('# Title\r\ntext\r\n## Sub\r\n')).toEqual([
      { level: 1, text: 'Title', from: 0 },
      { level: 2, text: 'Sub', from: 13 },
    ])
  })
})

describe('currentHeading', () => {
  const list = outline('# A\ntext\n## B\nmore')
  it('is the last heading at or before the cursor', () => {
    expect(currentHeading(list, 0)).toBe(0)
    expect(currentHeading(list, 6)).toBe(0)
    expect(currentHeading(list, list[1].from)).toBe(1)
    expect(currentHeading(list, 999)).toBe(1)
  })
  it('is -1 above the first heading', () => {
    expect(currentHeading(outline('intro\n# A'), 0)).toBe(-1)
  })
})

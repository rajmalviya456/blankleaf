import { describe, expect, it } from 'vitest'
import { canChunk, previewChunks } from './previewChunks'

describe('previewChunks', () => {
  it('splits at blank lines into chunks of about the target size, covering all the text', () => {
    const text = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} ${'word '.repeat(40)}`).join(
      '\n\n',
    )
    const chunks = previewChunks(text, 1000)
    expect(chunks.length).toBeGreaterThan(5)
    for (const c of chunks) expect(text.slice(c.offset, c.offset + c.text.length)).toBe(c.text)
    expect(chunks.map((c) => c.text).join('')).toBe(text)
  })

  it('never splits inside a code block', () => {
    const code = '```js\n' + 'line\n\n'.repeat(400) + '```'
    const text = `Intro\n\n${code}\n\nOutro`
    const chunks = previewChunks(text, 200)
    expect(chunks.some((c) => c.text.includes(code))).toBe(true)
  })

  it('keeps a whole note as one chunk when it is small', () => {
    expect(previewChunks('# Hi\n\ntext', 1000)).toEqual([{ text: '# Hi\n\ntext', offset: 0 }])
  })

  it('isn’t used when parts of the note refer to each other', () => {
    expect(canChunk('See note[^1].\n\n[^1]: the note')).toBe(false)
    expect(canChunk('A [link][ref].\n\n[ref]: https://x.test')).toBe(false)
    expect(canChunk('Plain [link](https://x.test) and text.')).toBe(true)
  })

  it('never cuts a list, an indented block, a <details> or a $$ block apart', () => {
    const filler = 'word '.repeat(60)
    const parts = [
      `- item ${filler}\n\n  - nested ${filler}`,
      `- loose ${filler}\n\n- loose two ${filler}`,
      `<details>\n<summary>More</summary>\n\n${filler}\n\n</details>`,
      `$$\nx = 1\n\ny = 2\n$$`,
      `1. first ${filler}\n\n   continued ${filler}`,
    ]
    for (const part of parts) {
      const text = `Intro ${filler}\n\n${part}\n\nOutro ${filler}`
      const chunks = previewChunks(text, 100)
      expect(chunks.some((c) => c.text.includes(part))).toBe(true)
      expect(chunks.map((c) => c.text).join('')).toBe(text)
    }
  })

  it('isn’t put out of step by a formula on one line, like the preview', () => {
    const f = 'word '.repeat(60)
    const block = `$$\nx = 1\n\ny = 2\n$$`
    for (const one of ['$$E = mc^2$$', '$$ a $$ and more', '$$$x$$$']) {
      const text = `Intro ${f}\n\n${one}\n\nMore ${f}\n\n${block}\n\nOutro ${f}`
      expect(previewChunks(text, 100).some((c) => c.text.includes(block))).toBe(true)
    }
  })

  it('ends a $$ block only where the preview does', () => {
    const f = 'word '.repeat(60)
    // `$$ x` inside a block is part of it, and so is a shorter fence than the one it opened with.
    for (const block of [`$$\nx = ${f}\n$$ x\n\ny = 2\n$$`, `$$$\nx = ${f}\n$$\n\ny = 2\n$$$`]) {
      const text = `Intro ${f}\n\n${block}\n\nOutro ${f}`
      expect(previewChunks(text, 100).some((c) => c.text.includes(block))).toBe(true)
    }
  })

  const filler = (n: number) => {
    let text = ''
    for (let i = 0; text.length < n; i++) text += `Paragraph ${i} has some words.\n\n`
    return text
  }

  it('ends a comment at --!> as browsers do, and chunks the text after it again', () => {
    const text = `<!--\n\nhidden\n\n--!>\n\n${filler(9000)}\n\n${filler(9000)}\n\nLater`
    const chunks = previewChunks(text)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.at(-1)!.text).not.toContain('<!--')
  })

  it('never ends a chunk inside an HTML comment or an HTML block that spans blank lines', () => {
    for (const [open, close] of [
      ['<!--', '-->'],
      // Browsers end a comment at --!> too.
      ['<!--', '--!>'],
      ['<pre>', '</pre>'],
      ['<script>', '</script>'],
      ['<style>', '</style>'],
      ['<details>', '</details>'],
      ['<div align="center">', '</div>'],
    ]) {
      const text = `${open}\n\n${filler(9000)}Secret\n\n${close}\n\nAfter`
      const chunks = previewChunks(text)
      expect(
        chunks.some((c) => c.text.includes(open) && c.text.includes(close)),
        open,
      ).toBe(true)
      expect(chunks.map((c) => c.text).join('')).toBe(text)
    }
    // A fence inside a comment opens nothing: the chunk after the comment can still be cut.
    const text = `<!--\n\`\`\`\n-->\n\n${filler(9000)}`
    expect(previewChunks(text).length).toBeGreaterThan(1)
  })

  it('doesn’t end a code block at a fence line with an info string, like the preview', () => {
    const block = '```\ncode\n\n' + `${filler(5000)}\`\`\`js\n\n${filler(5000)}\`\`\``
    const text = `Intro\n\n${block}\n\nOutro`
    expect(previewChunks(text).some((c) => c.text.includes(block))).toBe(true)
  })
})

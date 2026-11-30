import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { noteToHtml } from '../export/noteHtml'
import { MarkdownPreview } from './MarkdownPreview'
import { needsDiagrams, needsMath, prepareRichContent } from './richContent'

const engine = vi.hoisted(() => ({ renderDiagram: vi.fn() }))
vi.mock('./diagramEngine', () => engine)

beforeEach(() => {
  engine.renderDiagram.mockReset()
  engine.renderDiagram.mockResolvedValue('<svg data-testid="drawn"><text>Start</text></svg>')
})

describe('detecting rich content', () => {
  it('finds math and diagrams, and ignores prices', () => {
    expect(needsMath('Area $$x^2$$')).toBe(true)
    expect(needsMath('```math\nx\n```')).toBe(true)
    expect(needsMath('costs $5 and $10')).toBe(false)
    expect(needsDiagrams('```mermaid\ngraph TD\n```')).toBe(true)
    expect(needsDiagrams('say mermaid')).toBe(false)
  })

  it('finds them in quotes and lists too, for printing and exporting', async () => {
    const quoted = [
      '> ```mermaid\n> graph TD; A-->B\n> ```',
      '> > ```mermaid\n> > graph TD; A-->B\n> > ```',
      '- ```mermaid\n  graph TD; A-->B\n  ```',
    ]
    for (const source of quoted) {
      const extras = await prepareRichContent(source)
      expect(extras.diagrams?.get('graph TD; A-->B') ?? 'not drawn').toContain(
        'data-testid="drawn"',
      )
    }
    expect(needsMath('> ```math\n> x\n> ```')).toBe(true)
  })
})

describe('math', () => {
  it('draws inline and block math', async () => {
    const { container } = render(
      <MarkdownPreview source={'Area is $$x^2$$ here\n\n$$\ny = 1\n$$\n\n```math\nz\n```'} />,
    )
    await waitFor(() => expect(container.querySelectorAll('math')).toHaveLength(3))
  })

  it('leaves money alone', async () => {
    const { container } = render(<MarkdownPreview source={'From $5 to $10, and $$a$$'} />)
    await waitFor(() => expect(container.querySelector('math')).not.toBeNull())
    expect(container).toHaveTextContent('From $5 to $10')
  })

  it('shows bad math without breaking the page', async () => {
    const { container } = render(<MarkdownPreview source={'$$\\frac{1$$ and **fine**'} />)
    await waitFor(() => expect(container.querySelector('strong')).toHaveTextContent('fine'))
  })

  it('says why a formula can’t be drawn, in a colour that reads on either theme', async () => {
    const { container } = render(<MarkdownPreview source={'$$\\frac{1$$ and **fine**'} />)
    await waitFor(() => expect(container.querySelector('.katex-error')).not.toBeNull())
    const error = container.querySelector<HTMLElement>('.katex-error')!
    // KaTeX's own red is 3.16:1 on the dark theme; the theme's danger colour reads on both.
    expect(error.style.color).not.toBe('rgb(204, 0, 0)')
    expect(error.style.color).toBe('var(--danger)')
    // Not only in a tooltip: there's no hovering on a phone, or with a keyboard.
    expect(error).toHaveTextContent(
      /^\\frac\{1 \(couldn’t draw this formula: [^)]*expected '}' at end of input\)$/i,
    )
    expect(error).not.toHaveAttribute('title')
  })

  it('shows an unknown command in the same colour, in a formula it can still draw', async () => {
    const { container } = render(<MarkdownPreview source={'$$\\foo + 1$$'} />)
    await waitFor(() => expect(container.querySelector('math')).not.toBeNull())
    // A MathML colour can't be a theme colour (var()): it's coloured by its class instead.
    const command = container.querySelector('mstyle')!
    expect(command.getAttribute('class')).toBe('katex-error')
    expect(command.getAttribute('mathcolor')).toBeNull()
    expect(command.textContent).toBe('\\foo')
  })

  it('can’t run scripts through math', async () => {
    const { container } = render(<MarkdownPreview source={'$$\\href{javascript:alert(1)}{x}$$'} />)
    await waitFor(() => expect(container.querySelector('math, .katex-error, code')).not.toBeNull())
    expect(container.querySelector('a[href^="javascript"]')).toBeNull()
  })

  it('lets the keyboard scroll a wide formula on its own line sideways', async () => {
    render(<MarkdownPreview source={'Inline $$x$$ here\n\n$$\ny = x^2\n$$'} />)
    const formula = await screen.findByRole('group', { name: 'Formula' })
    expect(formula).toHaveAttribute('tabindex', '0')
    expect(formula).toHaveClass('katex-display')
    expect(formula.querySelector('math[display="block"]')).not.toBeNull()
    // One in a line of text doesn't scroll on its own: no stop for that one.
    expect(screen.getAllByRole('group')).toHaveLength(1)
  })
})

describe('diagrams', () => {
  const src = '```mermaid\ngraph TD; A-->B\n```'

  it('draws a Mermaid block', async () => {
    render(<MarkdownPreview source={src} />)
    expect(await screen.findByRole('img', { name: 'Diagram' })).toBeInTheDocument()
    expect(engine.renderDiagram).toHaveBeenCalledWith(
      'graph TD; A-->B',
      false,
      expect.any(AbortSignal),
    )
  })

  it('is named and described by its own accTitle and accDescr', async () => {
    engine.renderDiagram.mockResolvedValue(
      '<svg aria-labelledby="t" aria-describedby="d"><title id="t">Publishing steps</title><desc id="d">From draft to post</desc></svg>',
    )
    render(<MarkdownPreview source={src} />)
    const diagram = await screen.findByRole('img', { name: 'Publishing steps' })
    expect(diagram).toHaveAccessibleDescription('From draft to post')
  })

  it('without a title of its own, is named by its kind', async () => {
    // Mermaid notes the kind it drew on the SVG; here each diagram's "code" is that kind.
    engine.renderDiagram.mockImplementation(
      async (kind: string) => `<svg aria-roledescription="${kind}"><text>Start</text></svg>`,
    )
    const kinds = ['flowchart-v2', 'classDiagram', 'er', 'gitGraph']
    render(
      <MarkdownPreview source={kinds.map((k) => `\`\`\`mermaid\n${k}\n\`\`\``).join('\n\n')} />,
    )
    for (const name of [
      'Flowchart diagram',
      'Class diagram',
      'Entity relationship diagram',
      'Git graph diagram',
    ])
      expect(await screen.findByRole('img', { name })).toBeInTheDocument()
  })

  it('keeps the code visible when a diagram can’t be drawn', async () => {
    engine.renderDiagram.mockRejectedValue(new Error('bad'))
    render(<MarkdownPreview source={src} />)
    expect(await screen.findByText(/couldn’t be drawn/)).toBeInTheDocument()
    expect(screen.getByText('graph TD; A-->B')).toBeInTheDocument()
  })

  it('says a valid diagram that’s too big is too big, not wrong, and keeps its code', async () => {
    engine.renderDiagram.mockRejectedValue(
      new Error('Edge limit exceeded. 501 edges found, but the limit is 500.'),
    )
    render(<MarkdownPreview source={src} />)
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(/too big to draw/)
    expect(status).not.toHaveTextContent(/syntax/i)
    expect(screen.getByText('graph TD; A-->B')).toBeInTheDocument()
  })

  it('redraws when the theme changes', async () => {
    document.documentElement.dataset.theme = 'light'
    render(<MarkdownPreview source={src} />)
    await screen.findByRole('img', { name: 'Diagram' })
    document.documentElement.dataset.theme = 'dark'
    await waitFor(() =>
      expect(engine.renderDiagram).toHaveBeenLastCalledWith(
        'graph TD; A-->B',
        true,
        expect.any(AbortSignal),
      ),
    )
    document.documentElement.dataset.theme = 'light'
  })

  it('lets the keyboard scroll a wide diagram, or its code, sideways', async () => {
    engine.renderDiagram.mockRejectedValueOnce(new Error('bad'))
    render(<MarkdownPreview source={src} />)
    await screen.findByText(/couldn’t be drawn/)
    const code = screen.getByRole('group', { name: 'Diagram code' })
    expect(code.tagName).toBe('PRE')
    expect(code).toHaveAttribute('tabindex', '0')
    expect(code).toHaveTextContent('graph TD; A-->B')
    cleanup()

    render(<MarkdownPreview source={src} />)
    const box = await screen.findByRole('group', { name: 'Diagram' })
    expect(box).toHaveAttribute('tabindex', '0')
    expect(box).toHaveClass('md-diagram')
    // The drawing inside is still an image, named as before.
    expect(within(box).getByRole('img', { name: 'Diagram' })).toBeInTheDocument()
  })

  it('keeps the focus when the drawing takes the place of the code that had it', async () => {
    render(<MarkdownPreview source={src} />)
    // Shown until drawn: the keyboard can stop there.
    screen.getByRole('group', { name: 'Diagram code' }).focus()
    await screen.findByRole('img', { name: 'Diagram' })
    expect(screen.getByRole('group', { name: 'Diagram' })).toHaveFocus()
  })

  it('leaves other code blocks alone', () => {
    const { container } = render(<MarkdownPreview source={'```js\nconst a = 1\n```'} />)
    expect(container.querySelector('pre code')).toHaveTextContent('const a = 1')
    expect(engine.renderDiagram).not.toHaveBeenCalled()
  })
})

describe('exports', () => {
  it('include drawn math and diagrams in the web page', async () => {
    const html = await noteToHtml({
      ...newNoteDraft(1, DEFAULT_SETTINGS),
      mode: 'markdown',
      content: '$$x$$\n\n```mermaid\ngraph TD; A-->B\n```',
    })
    expect(html).toContain('<math')
    expect(html).toContain('data-testid="drawn"')
  })

  it('keep a diagram’s own title as its name in the web page', async () => {
    engine.renderDiagram.mockResolvedValue(
      '<svg aria-labelledby="t"><title id="t">Publishing steps</title></svg>',
    )
    const html = await noteToHtml({
      ...newNoteDraft(1, DEFAULT_SETTINGS),
      mode: 'markdown',
      content: '```mermaid\ngraph TD; A-->B\n```',
    })
    const body = new DOMParser().parseFromString(html, 'text/html').body.innerHTML
    render(<div dangerouslySetInnerHTML={{ __html: body }} />)
    expect(screen.getByRole('img', { name: 'Publishing steps' })).toBeInTheDocument()
  })

  /** The exported page, and its style rules for a light and a dark system, by selector. */
  async function exported(content: string) {
    const html = await noteToHtml({
      ...newNoteDraft(1, DEFAULT_SETTINGS),
      mode: 'markdown',
      content,
    })
    const page = new DOMParser().parseFromString(html, 'text/html')
    const style = document.createElement('style')
    style.textContent = page.querySelector('style')!.textContent
    document.head.append(style)
    const rules = [...style.sheet!.cssRules]
    style.remove()
    const media = rules.find(
      (r): r is CSSMediaRule => r instanceof CSSMediaRule && /dark/.test(r.media.mediaText),
    )
    const find = (list: CSSRule[], selector: string) =>
      list.find((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText === selector)
        ?.style
    return {
      page,
      light: (selector: string) => find(rules, selector),
      dark: (selector: string) => find([...(media?.cssRules ?? [])], selector),
    }
  }

  it('put diagrams on a light panel when the page is dark (they’re drawn in dark lines)', async () => {
    const { page, dark } = await exported('```mermaid\ngraph TD; A-->B\n```')
    expect(page.querySelector('.md-diagram [data-testid="drawn"]')).not.toBeNull()
    expect(dark('.md-diagram')?.backgroundColor).toBe('rgb(255, 255, 255)')
    // Dark text, for any part of a drawing that takes the page's text colour.
    expect(dark('.md-diagram')?.color).toBe('rgb(27, 30, 37)')
  })

  it('show why a formula can’t be drawn, in a red that reads on a light or dark page', async () => {
    const { page, light, dark } = await exported('$$\\frac{1$$')
    expect(page.querySelector('.katex-error')?.textContent).toMatch(/couldn’t draw this formula/i)
    expect(light('.katex-error')?.color).toBe('var(--danger)')
    expect(light(':root')?.getPropertyValue('--danger')).toBe('#c42b3b')
    expect(dark(':root')?.getPropertyValue('--danger')).toBe('#ff6b7a')
  })

  it('let the keyboard stop at a formula on its own line, or a diagram, to scroll it', async () => {
    const { page, light } = await exported('$$\ny = x^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```')
    const formula = page.querySelector('[role="group"][aria-label="Formula"]')
    expect(formula?.getAttribute('tabindex')).toBe('0')
    expect(formula?.querySelector('math')).not.toBeNull()
    // The box scrolls, not the formula in it.
    expect(light('.katex-display')?.overflowX).toBe('auto')
    expect(light('.katex-display')?.display).toBe('block')
    expect(light('math[display=block]')?.overflowX ?? '').toBe('')
    const diagram = page.querySelector('[role="group"][aria-label="Diagram"]')
    expect(diagram?.getAttribute('tabindex')).toBe('0')
    expect(diagram?.querySelector('[role="img"] [data-testid="drawn"]')).not.toBeNull()
  })
})

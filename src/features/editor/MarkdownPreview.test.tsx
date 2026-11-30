import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { App } from '../../app/App'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { createAppStore, initStore } from '../../store/store'
import { noteToHtml } from '../export/noteHtml'
import { MarkdownPreview } from './MarkdownPreview'

describe('MarkdownPreview', () => {
  it('renders headings, lists and task lists', () => {
    render(
      <MarkdownPreview
        source={'# Title\n\n- one\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |'}
      />,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Title' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('checkbox')).toBeChecked()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  it('shows a blank task line (as templates have) as a box that can be ticked', () => {
    const ticked: number[] = []
    const source = '- [ ]\n- [x]\n- [ ] real'
    render(<MarkdownPreview source={source} onToggleTask={(at) => ticked.push(at)} />)
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes).toHaveLength(3)
    expect(boxes[1]).toBeChecked()
    expect(boxes[0]).toHaveAccessibleName('Empty task')
    expect(screen.queryByText('[ ]')).toBeNull()
    fireEvent.click(boxes[0])
    expect(ticked).toEqual([0])
  })

  it('shows a tick at once, then follows the text: undone, the box is empty again', () => {
    const tick = vi.fn()
    const { rerender } = render(<MarkdownPreview source="- [ ] a" onToggleTask={tick} />)
    const box = screen.getByRole('checkbox', { name: 'a' })
    fireEvent.click(box)
    expect(tick).toHaveBeenCalledWith(0)
    expect(box).toBeChecked()
    rerender(<MarkdownPreview source="- [x] a" onToggleTask={tick} />)
    expect(box).toBeChecked()
    // Cmd+Z in the editor beside it.
    rerender(<MarkdownPreview source="- [ ] a" onToggleTask={tick} />)
    expect(box).not.toBeChecked()
  })

  it('doesn’t pass a tick on to the next item when a line above goes', () => {
    const tick = vi.fn()
    const { rerender } = render(
      <MarkdownPreview source={'- [ ] milk\n- [ ] eggs'} onToggleTask={tick} />,
    )
    fireEvent.click(screen.getByRole('checkbox', { name: 'milk' }))
    rerender(<MarkdownPreview source={'- [x] milk\n- [ ] eggs'} onToggleTask={tick} />)
    rerender(<MarkdownPreview source="- [ ] eggs" onToggleTask={tick} />)
    const eggs = screen.getByRole('checkbox', { name: 'eggs' })
    expect(eggs).not.toBeChecked()
    fireEvent.click(eggs)
    expect(eggs).toBeChecked()
  })

  it('shows checklists with blank lines between items as boxes, without bullets', () => {
    // The stylesheet's list rules (the test setup leaves CSS out).
    const css = readFileSync(join(process.cwd(), 'src/styles/index.css'), 'utf8')
    const style = document.createElement('style')
    style.textContent = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*\}/g)]
      .filter(([rule, selector]) => selector.includes('.md-preview') && rule.includes('list-style'))
      .map(([rule]) => rule)
      .join('\n')
    document.head.append(style)
    const { container } = render(
      <MarkdownPreview
        source={'- [ ] tight\n- [x] list\n\nAnd:\n\n- [ ] loose\n\n- [ ]\n\n- plain'}
      />,
    )
    const items = [...container.querySelectorAll('li')]
    const bullet = (li: Element) => getComputedStyle(li).listStyleType
    expect(items.slice(0, 4).map(bullet)).toEqual(['none', 'none', 'none', 'none'])
    // An item without a box keeps its bullet.
    expect(bullet(items[4])).not.toBe('none')
    style.remove()
  })

  it('names read-only task boxes by their item too (shared, printed and exported notes)', async () => {
    const source = '- [ ] buy milk\n- [x] call mum\n- [ ]'
    render(<MarkdownPreview source={source} />)
    expect(screen.getByRole('checkbox', { name: 'buy milk' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'call mum' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Empty task' })).toBeDisabled()
    const html = await noteToHtml({
      ...newNoteDraft(1, DEFAULT_SETTINGS),
      mode: 'markdown',
      content: source,
    })
    const page = new DOMParser().parseFromString(html, 'text/html')
    expect([...page.querySelectorAll('input')].map((i) => i.getAttribute('aria-label'))).toEqual([
      'buy milk',
      'call mum',
      'Empty task',
    ])
  })

  it('strips <script> and on* handlers', () => {
    const { container } = render(
      <MarkdownPreview
        source={
          '<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))'
        }
      />,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.innerHTML).not.toMatch(/onerror/i)
    expect(container.innerHTML).not.toMatch(/javascript:/i)
  })

  it('highlights fenced code by language', () => {
    const { container } = render(
      <MarkdownPreview source={'```js\nconst x = 1\n```\n\n```ruby\ndef test\nend\n```'} />,
    )
    const keywords = [...container.querySelectorAll('.hljs-keyword')].map((n) => n.textContent)
    expect(keywords).toEqual(expect.arrayContaining(['const', 'def', 'end']))
    expect(container.querySelector('.hljs-number')?.textContent).toBe('1')
  })

  it.each([
    ['dockerfile', 'FROM node:24\nRUN npm ci'],
    ['powershell', 'Get-ChildItem -Path C:\\ | Where-Object { $_.Length -gt 1 }'],
    ['nginx', 'server {\n  listen 80;\n}'],
  ])('highlights %s fences like the editor does', (lang, code) => {
    const { container } = render(<MarkdownPreview source={`\`\`\`${lang}\n${code}\n\`\`\``} />)
    expect(container.querySelectorAll('[class*="hljs-"]').length).toBeGreaterThan(0)
  })

  it('leaves unknown or unlabeled fences as plain text', () => {
    const { container } = render(
      <MarkdownPreview source={'```\nplain words\n```\n\n```nosuchlang\nx\n```'} />,
    )
    expect(container.querySelectorAll('[class*="hljs-"]')).toHaveLength(0)
    expect(container.textContent).toContain('plain words')
  })

  it('breaks a line at <br>, in table cells too, and keeps other HTML out', () => {
    const { container } = render(
      <MarkdownPreview
        source={
          'one<br>two<BR/>three<br />four\n\n| a |\n|---|\n| x<br>y |\n\nno<br onclick="alert(1)">way'
        }
      />,
    )
    const [first, last] = container.querySelectorAll('p')
    expect(first.innerHTML).toBe('one<br>two<br>three<br>four')
    expect(container.querySelector('td')?.innerHTML).toBe('x<br>y')
    // The handler goes; the line break stays.
    expect(last.innerHTML).toBe('no<br>way')
  })

  it('draws the HTML a note may hold (details, kbd, sub), never scripts or handlers', () => {
    const { container } = render(
      <MarkdownPreview
        source={[
          '<details><summary>More</summary>',
          '',
          'Hidden **words**',
          '',
          '</details>',
          '',
          'Press <kbd>Ctrl</kbd>+<kbd>K</kbd>, H<sub>2</sub>O',
          '',
          '<script>window.ran = 1</script>',
          '',
          '<img src="x.png" alt="pic" onerror="window.ran = 2">',
          '',
          '<a href="javascript:window.ran=3">bad</a>',
        ].join('\n')}
      />,
    )
    const details = container.querySelector('details')!
    expect(details.querySelector('summary')).toHaveTextContent('More')
    expect(details.querySelector('strong')).toHaveTextContent('words')
    expect([...container.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Ctrl', 'K'])
    expect(container.querySelector('sub')).toHaveTextContent('2')
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).not.toHaveAttribute('onerror')
    expect(container.querySelector('a[href^="javascript"]')).toBeNull()
    expect((window as unknown as { ran?: number }).ran).toBeUndefined()
  })

  it('lets the keyboard scroll code blocks and tables sideways', () => {
    render(
      <MarkdownPreview source={'```js\nconst x = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'} />,
    )
    const code = screen.getByRole('group', { name: 'Code' })
    expect(code.tagName).toBe('PRE')
    expect(code).toHaveAttribute('tabindex', '0')
    const table = screen.getByRole('group', { name: 'Table' })
    expect(table).toHaveAttribute('tabindex', '0')
    expect(within(table).getByRole('table')).toBeInTheDocument()
  })

  it('opens links in a new tab safely', () => {
    render(<MarkdownPreview source={'[site](https://example.com)'} />)
    const a = screen.getByRole('link', { name: 'site' })
    expect(a).toHaveAttribute('target', '_blank')
    expect(a).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('shows a note nested thousands of levels deep as plain text (shared notes too)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}) // React reports the caught error
    const deep = '>'.repeat(3000) + ' x'
    expect(() => render(<MarkdownPreview source={deep} remoteImages={false} />)).not.toThrow()
    expect(screen.getByText(/couldn’t be shown as formatted text/)).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it.each(['[x](#note:%zz)', '[sale](#note:50%off)', '[x](#note:%E0%A4)'])(
    'shows a malformed note link (%s) instead of crashing',
    (source) => {
      const opened: string[] = []
      expect(() =>
        render(<MarkdownPreview source={source} onOpenNote={(t) => opened.push(t)} />),
      ).not.toThrow()
      fireEvent.click(screen.getByRole('link'))
      expect(opened).toHaveLength(1)
    },
  )
})

describe('footnotes and other in-page links', () => {
  const source = 'A claim[^1].\n\n[^1]: Source.'

  it('jump within the preview instead of opening a new tab', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<MarkdownPreview source={source} />)
    const ref = screen.getByRole('link', { name: '1' })
    expect(ref).not.toHaveAttribute('target')
    const footnote = document.getElementById(ref.getAttribute('href')!.slice(1))
    expect(footnote).not.toBeNull()
    fireEvent.click(ref)
    expect(scroll.mock.contexts).toContain(footnote)
    // The address bar's # belongs to the app (share links live there).
    expect(location.hash).toBe('')
    scroll.mockRestore()
  })

  it('take the focus along, and the back link returns to the reference', () => {
    render(<MarkdownPreview source={source} />)
    const ref = screen.getByRole('link', { name: '1' })
    fireEvent.click(ref)
    const footnote = document.activeElement as HTMLElement
    expect(footnote).toHaveTextContent('Source.')
    fireEvent.click(within(footnote).getByRole('link', { name: /back to reference/i }))
    expect(document.activeElement).toBe(ref)
  })

  it('keep the sanitizer’s id prefix, once, so a note can’t clobber page globals', () => {
    const { container } = render(<MarkdownPreview source={source} />)
    const ids = [...container.querySelectorAll('[id]')].map((e) => e.id)
    expect(ids.length).toBeGreaterThan(0)
    for (const id of ids) expect(id).toMatch(/^user-content-(?!user-content-)/)
  })

  it('go to a heading, and take the focus there', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    const { container } = render(
      <MarkdownPreview
        source={'[Go](#setup) or [Café](#café-au-lait)\n\n# Setup\n\n## Café au lait'}
      />,
    )
    const go = screen.getByRole('link', { name: 'Go' })
    fireEvent.click(go)
    const setup = screen.getByRole('heading', { name: 'Setup' })
    expect(container.querySelector(go.getAttribute('href')!)).toBe(setup)
    expect(scroll.mock.contexts).toContain(setup)
    expect(setup).toHaveFocus()
    // Spelled with accents, the link comes encoded (#caf%C3%A9-au-lait), as in the address bar.
    fireEvent.click(screen.getByRole('link', { name: 'Café' }))
    expect(screen.getByRole('heading', { name: 'Café au lait' })).toHaveFocus()
    expect(location.hash).toBe('')
    scroll.mockRestore()
  })

  it('name headings the way GitHub does', () => {
    const { container } = render(
      <MarkdownPreview
        source={
          '# Hello, World!\n\n## Hello, World!\n\n### What’s new? (v2.0)\n\n## Notes\n\n## Notes'
        }
      />,
    )
    expect([...container.querySelectorAll('h1, h2, h3')].map((h) => h.id)).toEqual([
      'user-content-hello-world',
      'user-content-hello-world-1',
      'user-content-whats-new-v20',
      'user-content-notes',
      'user-content-notes-1',
    ])
  })

  it('work as plain anchors in an exported page', async () => {
    const html = await noteToHtml({
      ...newNoteDraft(1, DEFAULT_SETTINGS),
      mode: 'markdown',
      content: source,
    })
    const page = new DOMParser().parseFromString(html, 'text/html')
    const links = [...page.querySelectorAll('a[href^="#"]')]
    expect(links).toHaveLength(2)
    for (const a of links) {
      expect(a.getAttribute('target')).toBeNull()
      expect(page.getElementById(a.getAttribute('href')!.slice(1))).not.toBeNull()
    }
  })
})

describe('preview modes', () => {
  function setup(mode: 'plain' | 'markdown') {
    const store = initStore(createAppStore())
    const id = store.getState().newNote()
    store.getState().updateContent(id, '# Hello')
    if (mode === 'markdown') store.getState().setLanguage(id, 'markdown')
    render(<App />)
    return { id, s: () => store.getState() }
  }
  const cycle = () =>
    act(() => void fireEvent.keyDown(window, { code: 'KeyP', key: 'p', altKey: true }))

  it('cycle goes edit → split → preview → edit', async () => {
    const { id, s } = setup('markdown')
    expect(screen.queryByRole('article', { name: /preview/i })).toBeNull()
    cycle()
    expect(s().session.perTab[id].previewMode).toBe('split')
    expect(await screen.findByRole('article', { name: /preview/i })).toBeInTheDocument()
    expect(document.querySelector('.cm-editor')).not.toBeNull()
    cycle()
    expect(s().session.perTab[id].previewMode).toBe('preview')
    expect(document.querySelector('.cm-editor')).toBeNull()
    cycle()
    expect(s().session.perTab[id].previewMode).toBe('edit')
  })

  it('preview toggle is only offered when mode is markdown', () => {
    const { id, s } = setup('plain')
    expect(screen.queryByRole('radiogroup', { name: /view/i })).toBeNull()
    cycle()
    expect(s().session.perTab[id]?.previewMode ?? 'edit').toBe('edit')
    act(() => s().setLanguage(id, 'markdown'))
    expect(screen.getByRole('radiogroup', { name: /view/i })).toBeInTheDocument()
  })
})

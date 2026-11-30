import { toggleComment } from '@codemirror/commands'
import { ensureSyntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { LANGUAGES } from '../../domain/languages'
import { hasComments, loadLanguage } from './languages'

describe('loadLanguage', () => {
  it('every LANGUAGES id loads an extension, except plain text', async () => {
    for (const { id } of LANGUAGES) {
      const ext = await loadLanguage(id)
      if (id === 'plaintext') expect(ext).toBeNull()
      else expect(ext, id).not.toBeNull()
    }
  })

  it('auto resolves to no language', async () => {
    expect(await loadLanguage('auto')).toBeNull()
  })
})

describe('comments', () => {
  it.each(['ini', 'nginx'] as const)('%s notes comment a line out with #', async (id) => {
    const view = new EditorView({
      state: EditorState.create({ doc: 'API_KEY=abc', extensions: [(await loadLanguage(id))!] }),
    })
    expect(toggleComment(view)).toBe(true)
    expect(view.state.doc.toString()).toBe('# API_KEY=abc')
    view.destroy()
  })

  it('every code format has comments, except JSON and Diff', async () => {
    for (const { id, kind } of LANGUAGES) {
      if (kind !== 'code') continue
      const state = EditorState.create({ extensions: [(await loadLanguage(id))!] })
      expect(hasComments(id), id).toBe(state.languageDataAt('commentTokens', 0).length > 0)
    }
    expect(hasComments('json')).toBe(false)
    expect(hasComments('diff')).toBe(false)
    expect(hasComments('markdown')).toBe(false)
  })
})

describe('markdown fences', () => {
  it.each([
    ['js', 'const x = 1', 'JavaScript', 'VariableDeclaration'],
    ['python', 'def f():\n    return 1', 'Python', 'FunctionDefinition'],
  ])('parses ```%s blocks with that language', async (fence, code, langName, node) => {
    const { languages } = await import('@codemirror/language-data')
    // In the app the fence language loads on demand and CodeMirror re-parses when idle;
    // pre-loading here keeps the parse synchronous for the test.
    await languages.find((l) => l.name === langName)!.load()
    const ext = await loadLanguage('markdown')
    const state = EditorState.create({
      doc: `# T\n\n\`\`\`${fence}\n${code}\n\`\`\`\n`,
      extensions: [ext!],
    })
    // resolveInner enters nested (mounted) parses; iterate() alone stays in the markdown tree.
    const tree = ensureSyntaxTree(state, state.doc.length, 5000)!
    const names: string[] = []
    for (
      let n: SyntaxNode | null = tree.resolveInner(state.doc.toString().indexOf(code) + 1, 1);
      n;
      n = n.parent
    )
      names.push(n.name)
    expect(names).toContain(node)
  })
})

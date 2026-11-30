/** Math and diagrams load only for notes that use them. */
import type { Code, Root } from 'mdast'
import remarkParse from 'remark-parse'
import { unified, type PluggableList } from 'unified'

export interface MathPlugins {
  remark: PluggableList
  rehype: PluggableList
}

/** Everything a static copy (print, export) needs up front, instead of loading as it appears. */
export interface RichExtras {
  math?: MathPlugins
  /** Finished drawings, by their Mermaid source. */
  diagrams?: Map<string, string>
}

// A fence can start a line, or follow a quote's `>` or a list item's marker (`> ```mermaid`).
export const needsMath = (source: string) =>
  /\$\$|^(?:[ \t]*(?:>|[-*+][ \t]|\d+[.)][ \t]))*[ \t]*(`{3,}|~{3,})[ \t]*math\b/m.test(source)
export const needsDiagrams = (source: string) =>
  /^(?:[ \t]*(?:>|[-*+][ \t]|\d+[.)][ \t]))*[ \t]*(`{3,}|~{3,})[ \t]*mermaid\b/m.test(source)

export async function loadMath(): Promise<MathPlugins> {
  const m = await import('./mathPlugins')
  return { remark: m.remarkMathPlugins, rehype: m.rehypeMathPlugins }
}

function diagramSources(source: string): string[] {
  const out: string[] = []
  const walk = (node: Root | Root['children'][number]) => {
    if (node.type === 'code' && (node as Code).lang === 'mermaid') out.push((node as Code).value)
    if ('children' in node) node.children.forEach(walk)
  }
  walk(unified().use(remarkParse).parse(source))
  return out
}

/** Prepare a note for printing or exporting. A diagram that can't be drawn stays as its code. */
export async function prepareRichContent(source: string): Promise<RichExtras> {
  const extras: RichExtras = {}
  // Offline, these may not be downloaded yet: the note still prints, with its source showing.
  if (needsMath(source)) extras.math = await loadMath().catch(() => undefined)
  if (needsDiagrams(source)) {
    extras.diagrams = new Map()
    const engine = await import('./diagramEngine').catch(() => null)
    for (const code of engine ? diagramSources(source) : []) {
      try {
        extras.diagrams.set(code, await engine!.renderDiagram(code))
      } catch {
        // Shown as code instead.
      }
    }
  }
  return extras
}

/**
 * Math in Markdown, loaded only for notes that use it. Math is written as $$x^2$$ or in a
 * ```math block: single dollars stay plain text, so prices like $5 and $10 are never mangled.
 * KaTeX outputs MathML, which browsers draw themselves, so exports need no fonts or styles.
 */
import type { Element, Root } from 'hast'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import type { PluggableList } from 'unified'

/** KaTeX's own red is too faint on the dark theme (3.16:1). */
const DANGER = 'var(--danger)'

/**
 * A formula KaTeX can't read stays as typed, with the reason after it: in a tooltip alone, it
 * couldn't be read on a phone or with a keyboard. An unknown command in a formula it can still
 * draw is marked too: a MathML colour can't be a theme colour, so .katex-error colours it.
 */
function rehypeMathErrors() {
  const visit = (node: Root | Element) => {
    for (const el of node.children) {
      if (el.type !== 'element') continue
      const { className, title, mathcolor } = el.properties
      if (Array.isArray(className) && className.includes('katex-error')) {
        const reason = String(title ?? '')
          .replace(/^(ParseError: )?KaTeX parse error: /, '')
          .replace(/ at (end of input|position \d+): [\s\S]*$/, ' at $1')
        delete el.properties.title
        el.children.push({
          type: 'text',
          value: ` (Couldn’t draw this formula${reason ? `: ${reason}` : ''})`,
        })
        continue
      }
      if (mathcolor === DANGER) {
        delete el.properties.mathcolor
        el.properties.className = ['katex-error']
      }
      // A formula on its own line scrolls sideways when it's wide: a stop for the keyboard, to
      // scroll it. A named group, as code blocks are (not a landmark: a note can have many).
      const display = el.children.some(
        (c) => c.type === 'element' && c.properties.display === 'block',
      )
      if (Array.isArray(className) && className.includes('katex') && display)
        Object.assign(el.properties, {
          className: ['katex', 'katex-display'],
          tabIndex: 0,
          role: 'group',
          ariaLabel: 'Formula',
        })
      visit(el)
    }
  }
  return (tree: Root) => visit(tree)
}

export const remarkMathPlugins: PluggableList = [[remarkMath, { singleDollarTextMath: false }]]
export const rehypeMathPlugins: PluggableList = [
  [
    rehypeKatex,
    { output: 'mathml', throwOnError: false, strict: 'ignore', trust: false, errorColor: DANGER },
  ],
  rehypeMathErrors,
]

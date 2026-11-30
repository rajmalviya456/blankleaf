/**
 * Makes a drawn diagram safe to show. Notes can come from other people, and a diagram must not
 * run code or contact another site (which would reveal who opened it, and when).
 */
import DOMPurify from 'dompurify'

/** Any url() that isn't a reference inside the drawing itself. */
const OUTSIDE_URL = /url\(\s*(?!['"]?#)[^)]*\)/gi
const OUTSIDE_HREF = /\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi

export function cleanDiagramSvg(svg: string): string {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['image', 'feImage', 'a'],
  })
    .replace(/[^;{}<>]*\\[0-9a-f]{1,6}[^;{}<>]*/gi, '') // CSS escapes can disguise a url()
    .replace(/@import[^;]*;?/gi, '')
    .replace(/image-set\([^)]*\)/gi, 'none')
    .replace(OUTSIDE_URL, 'none')
    .replace(OUTSIDE_HREF, '')
}

/**
 * Removes image shapes and sequence diagram participants' outside icons from a diagram's source.
 * Mermaid fetches these while it draws, before the finished drawing can be cleaned.
 */
export function withoutOutsideImages(code: string): string {
  const shapes = code.replace(/@\{[^}]*\}/g, (shape) =>
    shape.replace(/\b(?:img|image|src)\s*:\s*("[^"]*"|'[^']*'|[^,}\s]+)\s*,?\s*/gi, ''),
  )
  // Only in a sequence diagram: elsewhere a line can start with “properties” (an ER diagram's table).
  if (!/^\s*sequenceDiagram/im.test(code)) return shapes
  return shapes.replace(PROPERTIES, (statement, before: string, json: string) =>
    ownIconsOnly(json) ? statement : before,
  )
}

/** A `properties Alice: {…}` statement, as Mermaid reads one (to the end of the line, `;` or `#`). */
const PROPERTIES = /(^|[;}])\s*properties\b[^:\n;#]*:([^#\n;]*)/gim

/**
 * Properties Mermaid reads the same way (it decodes HTML entities first) with no icon, or only
 * one drawn in the diagram itself (`@clock`): anything else could be an outside image. Mermaid
 * copies a second statement's properties onto the first's, so `__proto__` could add an icon.
 */
function ownIconsOnly(json: string): boolean {
  if (/[&<\\]|__proto__/.test(json)) return false
  try {
    const p: unknown = JSON.parse(json)
    if (typeof p !== 'object' || p === null) return false
    const icon = (p as { icon?: unknown }).icon
    return icon === undefined || (typeof icon === 'string' && icon.trim().startsWith('@'))
  } catch {
    return false
  }
}

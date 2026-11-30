/**
 * Lazy CodeMirror language support per note format. Each pack is a separate chunk,
 * so the initial bundle stays small and a format loads the first time it's used.
 */
import { StreamLanguage } from '@codemirror/language'
import { Prec, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { languageMeta } from '../../domain/languages'
import type { LanguageId } from '../../domain/types'
import { logLanguage } from './logLanguage'
// Small, and the toolbar and shortcuts sheet need its list anyway.
import { markdownKeys, unlessReadOnly } from './markdownKeys'

type Loader = () => Promise<Extension>

const legacy = async (
  pick: () => Promise<Parameters<typeof StreamLanguage.define>[0]>,
  // What a mode doesn't say about itself, such as how to comment a line out.
  extra?: Record<string, unknown>,
) => {
  const mode = await pick()
  return StreamLanguage.define(
    extra ? { ...mode, languageData: { ...mode.languageData, ...extra } } : mode,
  )
}

/** In .env, INI and nginx files a line is commented out with #. */
const hashComments = { commentTokens: { line: '#' } }

const LOADERS: Partial<Record<LanguageId, Loader>> = {
  markdown: async () => {
    const [md, { languages }, { tableKeys }, { slashMenu }, { markdownFold }] = await Promise.all([
      import('@codemirror/lang-markdown'),
      import('@codemirror/language-data'),
      import('./markdownTable'),
      import('./slashMenu'),
      import('./markdownFold'),
    ])
    // Enter carries a list or quote on to the next line; on an empty item it ends the list
    // (as in Docs or Notion) instead of loosening it with a blank line. Neither checks for a
    // read-only view by itself.
    const listKeys = Prec.high(
      keymap.of([
        {
          key: 'Enter',
          run: unlessReadOnly(md.insertNewlineContinueMarkupCommand({ nonTightLists: false })),
        },
        { key: 'Backspace', run: unlessReadOnly(md.deleteMarkupBackward) },
      ]),
    )
    // Pasting a web address over selected words makes them a link, read-only or not: in a
    // read-only view (a shared note's source) a paste changes nothing.
    const readOnlyPaste = Prec.highest(
      EditorView.domEventHandlers({ paste: (_e, view) => view.state.readOnly }),
    )
    // GFM (tables, task lists, strikethrough) + highlighting inside ```lang fences,
    // each fence language loading on demand. Tab tidies tables; ⌘B and friends format;
    // headings, fences and lists collapse.
    return [
      listKeys,
      readOnlyPaste,
      md.markdown({ base: md.markdownLanguage, codeLanguages: languages, addKeymap: false }),
      tableKeys,
      markdownKeys,
      slashMenu,
      markdownFold,
    ]
  },
  log: async () => logLanguage,
  json: async () => {
    const [{ json }, { jsonLint }] = await Promise.all([
      import('@codemirror/lang-json'),
      import('./jsonLint'),
    ])
    return [json(), jsonLint]
  },
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  typescript: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  python: async () => (await import('@codemirror/lang-python')).python(),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  xml: async () => (await import('@codemirror/lang-xml')).xml(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  java: async () => (await import('@codemirror/lang-java')).java(),
  cpp: async () => (await import('@codemirror/lang-cpp')).cpp(),
  go: async () => (await import('@codemirror/lang-go')).go(),
  rust: async () => (await import('@codemirror/lang-rust')).rust(),
  php: async () => (await import('@codemirror/lang-php')).php(),
  scss: async () => (await import('@codemirror/lang-sass')).sass(),
  less: async () => (await import('@codemirror/lang-less')).less(),
  kotlin: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/clike')).kotlin),
  csharp: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/clike')).csharp),
  swift: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/swift')).swift),
  lua: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/lua')).lua),
  perl: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/perl')).perl),
  powershell: () =>
    legacy(async () => (await import('@codemirror/legacy-modes/mode/powershell')).powerShell),
  r: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/r')).r),
  nginx: () =>
    legacy(async () => (await import('@codemirror/legacy-modes/mode/nginx')).nginx, hashComments),
  ini: () =>
    legacy(
      async () => (await import('@codemirror/legacy-modes/mode/properties')).properties,
      hashComments,
    ),
  ruby: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  shell: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/shell')).shell),
  toml: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/toml')).toml),
  diff: () => legacy(async () => (await import('@codemirror/legacy-modes/mode/diff')).diff),
  dockerfile: () =>
    legacy(async () => (await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile),
}

/** Formats that have no comments at all, so Comment line has nothing to do there. */
const NO_COMMENTS: ReadonlySet<LanguageId> = new Set<LanguageId>(['json', 'diff'])

/** Whether Comment line (Cmd/Ctrl+/) works in a format: code, if it has comments. */
export const hasComments = (id: LanguageId): boolean =>
  languageMeta(id).kind === 'code' && !NO_COMMENTS.has(id)

const cache = new Map<LanguageId, Promise<Extension | null>>()

/** Language extension for a format, or null for plain text / auto. Cached per format. */
export function loadLanguage(id: LanguageId): Promise<Extension | null> {
  const loader = LOADERS[id]
  if (!loader) return Promise.resolve(null)
  let p = cache.get(id)
  if (!p) {
    // Code notes also get bracket and folding help; loaded with the language, so its
    // autocomplete dependency stays out of the startup download.
    const code = languageMeta(id).kind === 'code'
    p = Promise.all([loader(), code ? import('./codeEditing') : null])
      .then(([ext, help]): Extension => (help ? [ext, help.codeEditing] : ext))
      .catch((e) => {
        cache.delete(id)
        console.error(`Blankleaf: failed to load ${id} highlighting`, e)
        return null
      })
    cache.set(id, p)
  }
  return p
}

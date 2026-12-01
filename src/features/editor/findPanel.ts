/**
 * Compact floating find/replace widget for CodeMirror (replaces the stock search panel).
 *
 *   [▸] [ Find…            Aa ab .* ]  3 of 12  [↑] [↓] [×]
 *       [ Replace…                   ]  [Replace] [All]      ← shown after ▸
 *
 * Plain DOM (no React) because CodeMirror owns the panel's lifecycle.
 */
import { foldedRanges, unfoldEffect } from '@codemirror/language'
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search'
import {
  EditorState,
  type Extension,
  type SelectionRange,
  type StateEffect,
} from '@codemirror/state'
import { runScopeHandlers, type EditorView, type Panel, type ViewUpdate } from '@codemirror/view'
import { composing } from '../../lib/ime'
import { PHONE_QUERY } from '../../lib/media'
import { phoneStore, sameOverlay, type PhoneOverlay } from '../phone/phoneStore'

const MAX_COUNT = 9999
/** Numbers each panel's count, so a note beside another has its own. */
let panels = 0

const ICONS = {
  chevron: '<path d="m9 18 6-6-6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
}

function svg(paths: string): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  html = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  if (html) node.innerHTML = html
  return node
}

/** Counting reads a long note this many characters at a time. */
const STRETCH = 10_000
/** How long counting may hold up typing at a time (ms): a long note takes several turns. */
const TURN = 16

/** The matches of one query in one version of the note, as far as counting has got. */
interface Tally {
  state: EditorState
  query: SearchQuery
  /** Where each match starts and ends, in order. */
  from: number[]
  to: number[]
  /** Everything before this has been read. */
  upTo: number
  done: boolean
  /** Stopped at MAX_COUNT. */
  capped: boolean
  /** How far past the end of a stretch a match that starts in it can run. */
  reach: number
}

const sameQuery = (a: SearchQuery, b: SearchQuery) =>
  a === b || (a.eq(b) && a.literal === b.literal)

/**
 * Reads on from where counting stopped, for one turn. CodeMirror checks plain text a character
 * at a time (about half a second for 2 million characters), so a long note is read a stretch
 * at a time, each looking a little past its end for a match that starts inside it.
 */
function countMore(t: Tally): void {
  const len = t.state.doc.length
  const stop = performance.now() + TURN
  do {
    // A regular expression runs natively: quick enough to read the whole note at once.
    const end = t.query.regexp ? len : Math.min(len, t.upTo + STRETCH)
    const cursor = t.query.getCursor(t.state, t.upTo, Math.min(len, end + t.reach))
    let next = end
    for (let r = cursor.next(); !r.done; r = cursor.next()) {
      // Starts in the next stretch, which finds it again.
      if (r.value.from >= end && end < len) break
      t.from.push(r.value.from)
      t.to.push(r.value.to)
      next = Math.max(next, r.value.to)
      if (t.from.length >= MAX_COUNT) {
        t.done = t.capped = true
        return
      }
    }
    t.upTo = next
    t.done = end >= len
  } while (!t.done && performance.now() < stop)
}

function startTally(state: EditorState, query: SearchQuery): Tally {
  const tally: Tally = {
    state,
    query,
    from: [],
    to: [],
    upTo: 0,
    done: false,
    capped: false,
    // Accents and letter case can make a match in the note longer than what was typed.
    reach: 2 * query.search.normalize('NFKD').length + 2,
  }
  countMore(tally)
  return tally
}

/** Which match the selection is on, counting from 1 (0 if none, or not counted yet). */
function matchAt(t: Tally, sel: SelectionRange): number {
  let lo = 0
  let hi = t.from.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (t.from[mid] < sel.from) lo = mid + 1
    else hi = mid
  }
  return t.from[lo] === sel.from && t.to[lo] === sel.to ? lo + 1 : 0
}

/** "n of m", where n is the match under the selection (0 if none); "n+" while still counting. */
function statusOf(t: Tally, sel: SelectionRange): string {
  const current = matchAt(t, sel)
  const total = t.from.length
  if (t.capped) return `${current || '?'} of ${MAX_COUNT}+`
  if (!t.done) return total ? `${current || '?'} of ${total}+` : 'Searching…'
  return total ? `${current} of ${total}` : 'No results'
}

/** Gap between the widget's bottom edge and a line scrolled up to sit just under it. */
const ROOM_GAP = 6

/**
 * The widget floats over the top of the text, so the first lines could never scroll out from
 * under it: a match there stayed hidden. While it's open, the text gets that much room above
 * it (like VS Code's find widget). The scroll position moves by the same amount, so opening
 * and closing the widget doesn't shift the text; CodeMirror already keeps a match it scrolls
 * to clear of the widget.
 */
function makeRoomAbove(view: EditorView, panel: HTMLElement) {
  let room = 0
  let watcher: ResizeObserver | null = null
  const apply = (next: number) => {
    const delta = next - room
    if (!delta) return
    room = next
    if (next) view.dom.style.setProperty('--np-find-space', `${next}px`)
    else view.dom.style.removeProperty('--np-find-space')
    view.scrollDOM.scrollTop += delta
    view.requestMeasure()
  }
  const measure = () =>
    view.requestMeasure({
      read: () => {
        if (!panel.isConnected) return room
        const covered =
          panel.getBoundingClientRect().bottom - view.scrollDOM.getBoundingClientRect().top
        // The text already starts 14px down (or more in zen): only the rest is needed.
        const already = parseFloat(getComputedStyle(view.contentDOM).paddingTop) - room
        return Math.max(0, Math.ceil(covered + ROOM_GAP - already))
      },
      write: apply,
    })
  return {
    start() {
      measure()
      // Showing the Replace row makes the widget taller.
      if (typeof ResizeObserver !== 'undefined') {
        watcher = new ResizeObserver(measure)
        watcher.observe(panel)
      }
    },
    stop() {
      watcher?.disconnect()
      watcher = null
      view.requestMeasure({ read: () => 0, write: apply })
    },
  }
}

let finds = 0

/**
 * On a phone, Find sits on the overlay stack while it's open, as dialogs do (useBackStackEntry),
 * so Back closes it instead of leaving the app. Returns what takes it off again.
 */
function closeOnBack(view: EditorView): () => void {
  const phone = typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches
  if (!phone) return () => {}
  const entry: PhoneOverlay = { kind: 'layer', id: `find-${++finds}` }
  phoneStore.getState().open(entry)
  const unsubscribe = phoneStore.subscribe((s) => {
    if (s.stack.some((o) => sameOverlay(o, entry))) return
    unsubscribe()
    closeSearchPanel(view)
  })
  return () => {
    unsubscribe()
    phoneStore.getState().remove(entry)
  }
}

export function createFindPanel(view: EditorView): Panel {
  const dom = el('div', { class: 'np-find', role: 'search', 'aria-label': 'Find in note' })
  const q0 = getSearchQuery(view.state)

  const toggleReplace = el(
    'button',
    {
      type: 'button',
      class: 'np-find-btn np-find-expand',
      'aria-label': 'Toggle replace',
      'aria-expanded': 'false',
    },
    svg(ICONS.chevron),
  )
  const find = el('input', {
    class: 'np-find-input',
    'aria-label': 'Find',
    placeholder: 'Find',
    // Hebrew or Arabic typed here reads from the right.
    dir: 'auto',
    spellcheck: 'false',
    autocomplete: 'off',
    'main-field': 'true',
  })
  find.value = q0.search
  const opt = (label: string, text: string, on: boolean) =>
    el(
      'button',
      {
        type: 'button',
        class: 'np-find-opt',
        'aria-label': label,
        title: label,
        'aria-pressed': String(on),
      },
      text,
    )
  const caseBtn = opt('Match case', 'Aa', q0.caseSensitive)
  const wordBtn = opt('Whole word', 'ab', q0.wholeWord)
  const regexBtn = opt('Regular expression', '.*', q0.regexp)
  const field = el('div', { class: 'np-find-field' })
  field.append(find, caseBtn, wordBtn, regexBtn)

  const count = el('span', {
    class: 'np-find-count',
    'aria-live': 'polite',
    id: `np-find-count-${++panels}`,
  })
  const prev = el(
    'button',
    {
      type: 'button',
      class: 'np-find-btn',
      'aria-label': 'Previous match',
      title: 'Previous (Shift+Enter)',
    },
    svg(ICONS.up),
  )
  const next = el(
    'button',
    { type: 'button', class: 'np-find-btn', 'aria-label': 'Next match', title: 'Next (Enter)' },
    svg(ICONS.down),
  )
  const close = el(
    'button',
    { type: 'button', class: 'np-find-btn', 'aria-label': 'Close find', title: 'Close (Esc)' },
    svg(ICONS.close),
  )

  const row1 = el('div', { class: 'np-find-row' })
  row1.append(toggleReplace, field, count, prev, next, close)

  const replace = el('input', {
    class: 'np-find-input',
    'aria-label': 'Replace',
    placeholder: 'Replace',
    dir: 'auto',
    spellcheck: 'false',
    autocomplete: 'off',
  })
  replace.value = q0.replace
  const replaceOne = el(
    'button',
    {
      type: 'button',
      class: 'np-find-text-btn',
      'aria-label': 'Replace',
      title: 'Replace (Enter)',
    },
    'Replace',
  )
  const replaceEvery = el(
    'button',
    {
      type: 'button',
      class: 'np-find-text-btn',
      'aria-label': 'Replace all',
      title: 'Replace all (⌘/Ctrl+Enter)',
    },
    'All',
  )
  const row2 = el('div', { class: 'np-find-row np-find-replace', hidden: '' })
  const replaceField = el('div', { class: 'np-find-field' })
  replaceField.append(replace)
  row2.append(el('span', { class: 'np-find-spacer' }), replaceField, replaceOne, replaceEvery)
  dom.append(row1, row2)

  const pressed = (b: HTMLButtonElement) => b.getAttribute('aria-pressed') === 'true'

  const commit = () => {
    const query = new SearchQuery({
      search: find.value,
      replace: replace.value,
      caseSensitive: pressed(caseBtn),
      wholeWord: pressed(wordBtn),
      regexp: pressed(regexBtn),
      // Plain text is found and put in as typed (C:\temp stays C:\temp); only a regular
      // expression reads \n and \t, in Replace too.
      literal: !pressed(regexBtn),
    })
    // The editor's update (below) then refreshes the count.
    if (!sameQuery(query, getSearchQuery(view.state)))
      view.dispatch({ effects: setSearchQuery.of(query) })
  }

  let tally: Tally | null = null
  let counting: ReturnType<typeof setTimeout> | undefined

  const show = (state: EditorState) => {
    const query = getSearchQuery(state)
    const status = !query.search
      ? ''
      : !query.valid
        ? 'Not a valid regular expression'
        : tally
          ? statusOf(tally, state.selection.main)
          : ''
    // Only a change is announced (the count is a live region).
    if (count.textContent !== status) count.textContent = status
    count.dataset.empty = String(
      status === 'No results' || status === 'Not a valid regular expression',
    )
    const invalid = Boolean(query.search) && !query.valid
    find.setAttribute('aria-invalid', String(invalid))
    // "Not a valid regular expression" is read with the field, where it's fixed.
    if (invalid) find.setAttribute('aria-describedby', count.id)
    else find.removeAttribute('aria-describedby')
  }

  // The rest of a long note is counted in later turns, so typing never waits for it.
  const countRest = () => {
    if (!tally) return
    countMore(tally)
    if (tally.done) show(view.state)
    else counting = setTimeout(countRest)
  }

  // Matches are counted once per query and version of the note: moving the cursor only looks
  // up which one it's on.
  const refresh = (state: EditorState) => {
    const query = getSearchQuery(state)
    if (!tally || tally.state.doc !== state.doc || !sameQuery(tally.query, query)) {
      const edited = !!tally && sameQuery(tally.query, query)
      clearTimeout(counting)
      tally = query.valid ? startTally(state, query) : null
      if (tally && !tally.done) {
        counting = setTimeout(countRest)
        // A long note being typed in keeps its last count until it's been counted again.
        if (edited) return
      }
    }
    show(state)
  }

  const focusEditor = () => {
    closeSearchPanel(view)
    view.focus()
  }

  find.addEventListener('input', commit)
  replace.addEventListener('input', commit)
  for (const b of [caseBtn, wordBtn, regexBtn])
    b.addEventListener('click', () => {
      b.setAttribute('aria-pressed', String(!pressed(b)))
      commit()
      find.focus()
    })
  toggleReplace.addEventListener('click', () => {
    const open = row2.hasAttribute('hidden')
    if (open) row2.removeAttribute('hidden')
    else row2.setAttribute('hidden', '')
    toggleReplace.setAttribute('aria-expanded', String(open))
    dom.classList.toggle('np-find-open', open)
    ;(open ? replace : find).focus()
  })
  const go = (dir: 1 | -1) => {
    commit()
    if (dir === 1) findNext(view)
    else findPrevious(view)
  }
  next.addEventListener('click', () => go(1))
  prev.addEventListener('click', () => go(-1))
  close.addEventListener('click', focusEditor)
  replaceOne.addEventListener('click', () => {
    commit()
    replaceNext(view)
  })
  replaceEvery.addEventListener('click', () => {
    commit()
    replaceAll(view)
  })

  dom.addEventListener('keydown', (e) => {
    // While an input method is composing (Japanese, Chinese…), Enter or Escape only confirms
    // or cancels the text being typed.
    if (composing({ nativeEvent: e, keyCode: e.keyCode })) return
    if (e.key === 'Escape') {
      e.preventDefault()
      focusEditor()
    } else if (runScopeHandlers(view, e, 'search-panel')) {
      // The note's find keys work here too, not the browser's: Cmd/Ctrl+F, and Cmd/Ctrl+G or
      // F3 (with Shift to go back).
      e.preventDefault()
      if (document.activeElement === find) find.select()
    } else if (e.key === 'Enter' && e.target === find) {
      e.preventDefault()
      go(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Enter' && e.target === replace) {
      e.preventDefault()
      commit()
      if (e.metaKey || e.ctrlKey) replaceAll(view)
      else replaceNext(view)
    }
  })

  const space = makeRoomAbove(view, dom)
  let leaveStack = () => {}

  return {
    dom,
    top: true,
    mount() {
      find.focus()
      find.select()
      refresh(view.state)
      space.start()
      leaveStack = closeOnBack(view)
    },
    destroy() {
      clearTimeout(counting)
      space.stop()
      leaveStack()
    },
    update(u: ViewUpdate) {
      const query = getSearchQuery(u.state)
      const changed = !sameQuery(query, getSearchQuery(u.startState))
      if (changed && document.activeElement !== find) {
        // Query changed from outside (e.g. Cmd+F with a selection): mirror it.
        find.value = query.search
        caseBtn.setAttribute('aria-pressed', String(query.caseSensitive))
        wordBtn.setAttribute('aria-pressed', String(query.wholeWord))
        regexBtn.setAttribute('aria-pressed', String(query.regexp))
      }
      if (u.docChanged || u.selectionSet || changed) refresh(u.state)
    },
  }
}

/**
 * Cmd+F starts Find from the selected text. Find holds one line, found as typed, so text over
 * more than one line can't go in it (the box would drop the line break and look for something
 * else): Find keeps what it had instead.
 */
const oneLineFind = EditorState.transactionExtender.of((tr) => {
  const lines = (q: SearchQuery) => !q.regexp && q.search.includes('\n')
  if (!tr.effects.some((e) => e.is(setSearchQuery) && lines(e.value))) return null
  const before = getSearchQuery(tr.startState)
  const kept = lines(before) ? new SearchQuery({ search: '', literal: true }) : before
  return { effects: setSearchQuery.of(kept) }
})

/**
 * Going to a match opens any collapsed section it's in (markdownFold.ts). CodeMirror opens one
 * only when the cursor lands strictly inside it, so a match at the very end of a section
 * stayed hidden in the … chip.
 */
const openFoldsAtMatch = EditorState.transactionExtender.of((tr) => {
  if (!tr.selection || !(tr.isUserEvent('select.search') || tr.isUserEvent('input.replace')))
    return null
  const { from, to } = tr.selection.main
  const effects: StateEffect<unknown>[] = []
  foldedRanges(tr.startState)
    .map(tr.changes)
    .between(from, to, (a, b) => {
      if (a < to && b > from) effects.push(unfoldEffect.of({ from: a, to: b }))
    })
  return effects.length ? { effects } : null
})

/** Find & replace in a note: this widget, with text found as typed (unless it's a regex). */
export const findInNote: Extension = [
  search({ top: true, literal: true, createPanel: createFindPanel }),
  oneLineFind,
  openFoldsAtMatch,
]

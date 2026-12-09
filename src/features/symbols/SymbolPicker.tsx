import * as Popover from '@radix-ui/react-popover'
import { Omega } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { useStore } from 'zustand'
import { redo, undo } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { composing } from '../../lib/ime'
import { useIsPhone } from '../../lib/media'
import { getStore, useAppStore } from '../../store/store'
import { useBackStackEntry } from '../phone/useBackStackEntry'
import {
  EMOJI_CATEGORIES,
  SKIN_TONES,
  loadEmoji,
  withTone,
  type EmojiCategoryId,
  type EmojiGroup,
} from './emoji'
import { SYMBOL_GROUPS, findSymbols, type Sym } from './symbols'
import { symbolStore } from './symbolStore'
import { focusIsFree } from '../../ui/focusIsFree'

/** A box that takes typed text (Find or Replace, say), but not a number box. */
type Field = HTMLInputElement | HTMLTextAreaElement

function textField(el: Element | null): Field | null {
  const field =
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && el.selectionStart !== null)
      ? el
      : null
  return field && !field.readOnly && !field.disabled ? field : null
}

/** Types the text into the box at its cursor, and tells the box's listeners, as typing does. */
function typeInto(field: Field, text: string) {
  const end = field.value.length
  field.setRangeText(text, field.selectionStart ?? end, field.selectionEnd ?? end, 'end')
  field.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
  )
}

/** A box's text and selection, to go back to with Ctrl+Z. */
interface BoxState {
  value: string
  from: number
  to: number
}

const stateOf = (field: Field): BoxState => ({
  value: field.value,
  from: field.selectionStart ?? field.value.length,
  to: field.selectionEnd ?? field.value.length,
})

function putBack(field: Field, was: BoxState, inputType: 'historyUndo' | 'historyRedo') {
  field.setRangeText(was.value, 0, field.value.length)
  field.setSelectionRange(was.from, was.to)
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }))
}

/** The picker's tabs: each group of symbols, then every emoji. */
const TABS = [
  ...SYMBOL_GROUPS.map((g) => ({ id: g.id, label: g.label })),
  { id: 'emoji', label: 'Emoji' },
]

/**
 * Left and Right arrows (round the ends), Home and End move along a row of tabs and choose the
 * one they land on, as tabs do. `at` is the chosen tab's place in the row.
 */
function onTabsKeyDown(e: KeyboardEvent<HTMLElement>, at: number, choose: (i: number) => void) {
  if ((e.target as HTMLElement).getAttribute('role') !== 'tab') return
  const tabs = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')
  const last = tabs.length - 1
  const to =
    e.key === 'ArrowRight'
      ? at === last
        ? 0
        : at + 1
      : e.key === 'ArrowLeft'
        ? at <= 0
          ? last
          : at - 1
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? last
            : -1
  if (to < 0) return
  e.preventDefault()
  choose(to)
  tabs[to]?.focus()
}

/** Rows that Page Up and Page Down move by when the grid can't be measured. */
const PAGE_ROWS = 5

/**
 * The symbols to pick from, in rows of eight (six on a phone). It's one Tab stop: the arrow keys
 * move around it as it's laid out, Home and End to the ends of a row (with Ctrl or Cmd, to the
 * first and last), Page Up and Page Down a screenful; Enter or Space types the one you're on.
 * `list` names what it shows (a group, a category or a search): a new one starts at the top.
 */
function SymbolGrid({
  items,
  label,
  list,
  onPick,
}: {
  items: Sym[]
  label: string
  list: string
  onPick(sym: Sym): void
}) {
  const cols = useIsPhone() ? 6 : 8
  const grid = useRef<HTMLDivElement>(null)
  // The grid's Tab stop: the item last moved to or picked, back at the first in a new list.
  const [stop, setStop] = useState({ list, at: 0 })
  const at = stop.list === list ? Math.min(stop.at, items.length - 1) : 0

  // Each group, category and search shows from the top, not scrolled as the last one was.
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = 0
  }, [list])

  if (!items.length) return null
  const rows: Sym[][] = []
  for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols))
  const last = items.length - 1
  const lastRow = last - (last % cols)

  /** Down a row or a page, in the same column; past the end, to the last row (or its last item). */
  const down = (i: number, by: number) => {
    if (i + cols * by <= last) return i + cols * by
    if (i >= lastRow) return i
    return Math.min(lastRow + (i % cols), last)
  }
  /** Up a row or a page, in the same column, stopping at the first row. */
  const up = (i: number, by: number) => Math.max(i - cols * by, i % cols)
  /** Rows that fit in the grid's height. */
  const page = () => {
    const el = grid.current
    const row = el?.querySelector<HTMLElement>('[role="row"]')?.offsetHeight
    return el && row ? Math.max(1, Math.floor(el.clientHeight / row)) : PAGE_ROWS
  }
  /** Where a key moves on from item `i`, if it's one that moves. */
  const moveTo = (key: string, i: number, ends: boolean): number | undefined => {
    const rowStart = i - (i % cols)
    switch (key) {
      case 'ArrowRight':
        return Math.min(i + 1, last)
      case 'ArrowLeft':
        return Math.max(i - 1, 0)
      case 'ArrowDown':
        return down(i, 1)
      case 'ArrowUp':
        return up(i, 1)
      case 'PageDown':
        return down(i, page())
      case 'PageUp':
        return up(i, page())
      case 'Home':
        return ends ? 0 : rowStart
      case 'End':
        return ends ? last : Math.min(rowStart + cols - 1, last)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = Number((e.target as HTMLElement).dataset.index)
    if (Number.isNaN(i) || e.altKey || e.shiftKey) return
    const to = moveTo(e.key, i, e.ctrlKey || e.metaKey)
    if (to === undefined) return
    e.preventDefault()
    grid.current?.querySelector<HTMLElement>(`[data-index="${to}"]`)?.focus()
  }

  return (
    <div
      ref={grid}
      role="grid"
      aria-label={label}
      onKeyDown={onKeyDown}
      // On a phone it keeps at least two rows: the picker scrolls instead.
      className={`flex max-h-56 flex-col gap-0.5 overflow-y-auto ${rows.length > 2 ? 'max-sm:min-h-24' : ''}`}
    >
      {rows.map((row, r) => (
        <div
          key={r}
          role="row"
          className={`grid gap-0.5 ${cols === 6 ? 'grid-cols-6' : 'grid-cols-8'}`}
        >
          {row.map((s, c) => {
            const i = r * cols + c
            return (
              <div key={s.char + s.name} role="gridcell">
                <button
                  type="button"
                  tabIndex={i === at ? 0 : -1}
                  data-index={i}
                  aria-label={s.name}
                  title={s.name}
                  onFocus={() =>
                    setStop((was) => (was.list === list && was.at === i ? was : { list, at: i }))
                  }
                  onClick={() => onPick(s)}
                  className="grid h-9 w-full place-items-center rounded text-ui-18 text-fg hover:bg-bg-hover max-sm:min-h-11"
                >
                  {s.char}
                </button>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/**
 * Toolbar button and popup: pick a symbol or emoji to type it at the cursor. `view` is the
 * editor of the toolbar's note (none while that note shows only its preview). Opened from a
 * text box (Find or Replace), it types there instead.
 */
export function SymbolPicker({ className, view }: { className: string; view: EditorView | null }) {
  const open = useStore(symbolStore, (s) => s.open)
  const setOpen = symbolStore.getState().setOpen
  const [tab, setTab] = useState<string>(SYMBOL_GROUPS[0].id)
  const [category, setCategory] = useState<EmojiCategoryId>('smileys')
  const [query, setQuery] = useState('')
  const [emoji, setEmoji] = useState<EmojiGroup[] | null>(null)
  const [failed, setFailed] = useState(false)
  // What the status line says to screen readers: what was typed, or how many were found.
  const [said, setSaid] = useState('')
  const content = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  // The text box the picker was opened from, if any: what's picked goes there, not into the
  // note (over a match Find has selected), and closing goes back to it.
  const field = useRef<Field | null>(null)
  // What the picker typed into that box, to take back (and put back) with Ctrl+Z.
  const boxSteps = useRef<{ done: BoxState[]; undone: BoxState[] }>({ done: [], undone: [] })
  const counting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tone = useAppStore((s) => s.settings.emojiSkinTone)
  const ids = useId()

  // On a phone the button can be scrolled out of sight in the toolbar row (opened from the
  // palette, say): bring it back so the picker opens beside it, on screen.
  useLayoutEffect(() => {
    if (open) trigger.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [open])

  // Every emoji is a big list, so it loads the first time the picker opens.
  useEffect(() => {
    if (!open || emoji) return
    let live = true
    loadEmoji().then(
      (groups) => {
        if (!live) return
        setEmoji(groups)
        setFailed(false)
      },
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [open, emoji])

  const allEmoji = emoji?.flatMap((g) => g.items) ?? []
  const onEmojiTab = tab === 'emoji'
  const q = query.trim()
  const shown: Sym[] = (
    q
      ? findSymbols(query, allEmoji)
      : onEmojiTab
        ? (emoji?.find((g) => g.id === category)?.items ?? [])
        : (SYMBOL_GROUPS.find((g) => g.id === tab)?.items ?? [])
  ).map((s) => withTone(s, tone))
  const showTones = !!emoji && (onEmojiTab || (!!q && shown.some((s) => s.skins)))

  // The same words twice (the same symbol picked again) get a space on the end, which isn't
  // read out, so the change is heard.
  const say = useCallback(
    (words: string) => setSaid((was) => (was === words ? `${words}\u00a0` : words)),
    [],
  )
  const found = shown.length
  // How many were found, once typing pauses rather than at every key.
  useEffect(() => {
    if (!q) return
    counting.current = setTimeout(
      () => say(found === 1 ? '1 result' : found ? `${found} results` : `Nothing called “${q}”`),
      500,
    )
    return () => clearTimeout(counting.current)
  }, [q, found, say])

  // The picker stays open so several can be typed in a row; Escape or a click outside closes it.
  const pick = (sym: Sym) => {
    const box = field.current?.isConnected ? field.current : null
    if (box) {
      boxSteps.current.done.push(stateOf(box))
      boxSteps.current.undone = []
      typeInto(box, sym.char)
    }
    // Not insertText: it focuses the note, which would close the picker.
    else if (view) view.dispatch(view.state.replaceSelection(sym.char), { userEvent: 'input' })
    else return
    clearTimeout(counting.current)
    say(`Inserted ${sym.name}`)
  }

  // Cmd/Ctrl+Z (Shift+Cmd/Ctrl+Z or Ctrl+Y to redo) takes back what was typed, in the note or
  // the box it went into. In the search box they're that box's own.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target === search.current || e.altKey || !(e.metaKey || e.ctrlKey)) return
    const key = e.key.toLowerCase()
    const back = key === 'z' && !e.shiftKey
    const forward = (key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !e.shiftKey)
    if (!back && !forward) return
    e.preventDefault()
    const box = field.current?.isConnected ? field.current : null
    if (!box) {
      if (view) (back ? undo : redo)(view)
      return
    }
    const steps = boxSteps.current
    const [from, to] = back ? [steps.done, steps.undone] : [steps.undone, steps.done]
    const was = from.pop()
    if (!was) return
    to.push(stateOf(box))
    putBack(box, was, back ? 'historyUndo' : 'historyRedo')
  }

  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setQuery('')
      setSaid('')
    }
  }
  // On a phone, Back closes the picker as Escape does, not the app.
  useBackStackEntry(open, () => changeOpen(false))

  const groupTab = (id: string) => `${ids}group-${id}`
  const categoryTab = (id: string) => `${ids}category-${id}`
  const groupPanel = `${ids}group-panel`
  const categoryPanel = `${ids}category-panel`
  const grid = (label: string, list: string) => (
    <SymbolGrid items={shown} label={label} list={list} onPick={pick} />
  )
  const tones = showTones && (
    <div role="group" aria-label="Skin tone" className="flex flex-wrap items-center gap-1">
      {/* The hands say it on a phone, where the row has no room for the words too. */}
      <span aria-hidden="true" className="mr-auto px-1 text-ui-12 text-fg-muted max-sm:hidden">
        Skin tone
      </span>
      {SKIN_TONES.map((t) => (
        <button
          key={t.tone}
          type="button"
          aria-pressed={tone === t.tone}
          aria-label={t.label}
          title={t.label}
          onClick={() => getStore().getState().updateSettings({ emojiSkinTone: t.tone })}
          className="grid size-7 place-items-center rounded text-ui-15 hover:bg-bg-hover aria-pressed:bg-accent-soft aria-pressed:ring-1 aria-pressed:ring-accent max-sm:size-11"
        >
          <span aria-hidden="true">{t.sample}</span>
        </button>
      ))}
    </div>
  )
  const loading = (onEmojiTab || q) && !emoji && (
    <p role="status" className="px-1 text-ui-12 text-fg-faint">
      {failed ? 'Couldn’t load emoji. Close and open again to retry.' : 'Loading emoji…'}
    </p>
  )

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger
        ref={trigger}
        aria-label="Insert symbol or emoji"
        title="Insert symbol or emoji"
        disabled={!view}
        onMouseDown={(e) => e.preventDefault()}
        // A click leaves the focus where it was (above), so a box being typed in still has it.
        onClick={() => {
          if (open) return
          field.current = textField(document.activeElement)
          boxSteps.current = { done: [], undone: [] }
        }}
        className={className}
      >
        <Omega size={15} strokeWidth={1.75} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Insert symbol or emoji"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          // Stays on screen even when its button is partly or wholly scrolled away (phones,
          // 400% zoom); otherwise it would follow the button off the edge.
          sticky="always"
          ref={content}
          onKeyDown={onKeyDown}
          // Escape while typing with an input method (Japanese, Chinese…) only ends that typing.
          onEscapeKeyDown={(e) => {
            if (composing({ nativeEvent: e, keyCode: e.keyCode })) e.preventDefault()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // Back to the note (or the box it was opened from), after what was typed, unless a
            // click outside moved focus on.
            const back = field.current?.isConnected ? field.current : view
            field.current = null
            const now = document.activeElement
            if (focusIsFree(now) || content.current?.contains(now)) back?.focus()
          }}
          // No taller than the room beside the button: on a short screen the grid gives way first.
          className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[min(320px,calc(100vw-16px))] flex-col gap-2 overflow-y-auto rounded-md border border-border bg-bg-elev p-2 shadow-lg"
        >
          <input
            ref={search}
            type="search"
            autoFocus
            aria-label="Find a symbol"
            placeholder="Find a symbol: arrow, euro, check…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 rounded border border-border-field bg-bg px-2 text-ui-13 text-fg outline-none focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:h-11"
          />
          {q ? (
            <>
              {tones}
              {loading}
              {grid('Results', `find:${q}`)}
              {!shown.length && (
                // Said by the status line below, once typing pauses.
                <p aria-hidden="true" className="px-1 text-ui-12 text-fg-faint">
                  Nothing called “{q}”.
                </p>
              )}
            </>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Symbol groups"
                onKeyDown={(e) =>
                  onTabsKeyDown(
                    e,
                    TABS.findIndex((t) => t.id === tab),
                    (i) => setTab(TABS[i].id),
                  )
                }
                className="flex flex-wrap gap-1"
              >
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    id={groupTab(t.id)}
                    aria-selected={tab === t.id}
                    aria-controls={groupPanel}
                    tabIndex={tab === t.id ? 0 : -1}
                    onClick={() => setTab(t.id)}
                    className="rounded px-2 py-0.5 text-ui-12 text-fg-muted hover:bg-bg-hover aria-selected:bg-accent-soft aria-selected:font-medium aria-selected:text-fg max-sm:min-h-11 max-sm:min-w-11"
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div
                role="tabpanel"
                id={groupPanel}
                aria-labelledby={groupTab(tab)}
                className="flex min-h-0 flex-col gap-2"
              >
                {onEmojiTab ? (
                  <>
                    <div
                      role="tablist"
                      aria-label="Emoji categories"
                      onKeyDown={(e) =>
                        onTabsKeyDown(
                          e,
                          EMOJI_CATEGORIES.findIndex((c) => c.id === category),
                          (i) => setCategory(EMOJI_CATEGORIES[i].id),
                        )
                      }
                      // Nine 44px tabs don't fit across a phone: they wrap.
                      className="flex justify-between max-sm:flex-wrap max-sm:justify-start max-sm:gap-1"
                    >
                      {EMOJI_CATEGORIES.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          role="tab"
                          id={categoryTab(c.id)}
                          aria-selected={category === c.id}
                          aria-controls={categoryPanel}
                          tabIndex={category === c.id ? 0 : -1}
                          aria-label={c.label}
                          title={c.label}
                          onClick={() => setCategory(c.id)}
                          // The chosen one's edge, not only its faint tint, shows it (3:1).
                          className="grid size-8 place-items-center rounded text-ui-16 hover:bg-bg-hover aria-selected:bg-accent-soft aria-selected:ring-1 aria-selected:ring-accent max-sm:size-11"
                        >
                          <span aria-hidden="true">{c.icon}</span>
                        </button>
                      ))}
                    </div>
                    <div
                      role="tabpanel"
                      id={categoryPanel}
                      aria-labelledby={categoryTab(category)}
                      className="flex min-h-0 flex-col gap-2"
                    >
                      {tones}
                      {loading}
                      {grid(
                        EMOJI_CATEGORIES.find((c) => c.id === category)?.label ?? '',
                        `emoji:${category}`,
                      )}
                    </div>
                  </>
                ) : (
                  grid(TABS.find((t) => t.id === tab)?.label ?? '', `group:${tab}`)
                )}
              </div>
            </>
          )}
          <p role="status" className="sr-only">
            {said}
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

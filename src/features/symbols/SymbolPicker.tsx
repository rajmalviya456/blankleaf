import * as Popover from '@radix-ui/react-popover'
import { Omega } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import type { EditorView } from '@codemirror/view'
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

/**
 * Toolbar button and popup: pick a symbol or emoji to type it at the cursor. `view` is the
 * editor of the toolbar's note (none while that note shows only its preview).
 */
export function SymbolPicker({ className, view }: { className: string; view: EditorView | null }) {
  const open = useStore(symbolStore, (s) => s.open)
  const setOpen = symbolStore.getState().setOpen
  const [tab, setTab] = useState<string>(SYMBOL_GROUPS[0].id)
  const [category, setCategory] = useState<EmojiCategoryId>('smileys')
  const [query, setQuery] = useState('')
  const [emoji, setEmoji] = useState<EmojiGroup[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [inserted, setInserted] = useState('')
  const content = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const tone = useAppStore((s) => s.settings.emojiSkinTone)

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
  const shown: Sym[] = (
    query.trim()
      ? findSymbols(query, allEmoji)
      : onEmojiTab
        ? (emoji?.find((g) => g.id === category)?.items ?? [])
        : (SYMBOL_GROUPS.find((g) => g.id === tab)?.items ?? [])
  ).map((s) => withTone(s, tone))
  const showTones = !!emoji && (onEmojiTab || (!!query.trim() && shown.some((s) => s.skins)))

  // The picker stays open so several can be typed in a row; Escape or a click outside closes it.
  const pick = (sym: Sym) => {
    if (!view) return
    // Not insertText: it focuses the note, which would close the picker.
    view.dispatch(view.state.replaceSelection(sym.char), { userEvent: 'input' })
    setInserted(`Inserted ${sym.name}`)
  }
  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setQuery('')
      setInserted('')
    }
  }
  // On a phone, Back closes the picker as Escape does, not the app.
  useBackStackEntry(open, () => changeOpen(false))

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger
        ref={trigger}
        aria-label="Insert symbol or emoji"
        title="Insert symbol or emoji"
        disabled={!view}
        onMouseDown={(e) => e.preventDefault()}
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
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // Back to the note, after what was typed, unless a click outside moved focus on.
            const now = document.activeElement
            if (!now || now === document.body || content.current?.contains(now)) view?.focus()
          }}
          // No taller than the room beside the button: on a short screen the grid gives way first.
          className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[min(320px,calc(100vw-16px))] flex-col gap-2 overflow-y-auto rounded-md border border-border bg-bg-elev p-2 shadow-lg"
        >
          <input
            type="search"
            autoFocus
            aria-label="Find a symbol"
            placeholder="Find a symbol: arrow, euro, check…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 rounded border border-border-field bg-bg px-2 text-ui-13 text-fg outline-none focus:border-accent"
          />
          {!query.trim() && (
            <div role="tablist" aria-label="Symbol groups" className="flex flex-wrap gap-1">
              {SYMBOL_GROUPS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === g.id}
                  onClick={() => setTab(g.id)}
                  className="rounded px-2 py-0.5 text-ui-12 text-fg-muted hover:bg-bg-hover aria-selected:bg-accent-soft aria-selected:font-medium aria-selected:text-fg"
                >
                  {g.label}
                </button>
              ))}
              <button
                type="button"
                role="tab"
                aria-selected={onEmojiTab}
                onClick={() => setTab('emoji')}
                className="rounded px-2 py-0.5 text-ui-12 text-fg-muted hover:bg-bg-hover aria-selected:bg-accent-soft aria-selected:font-medium aria-selected:text-fg"
              >
                Emoji
              </button>
            </div>
          )}
          {!query.trim() && onEmojiTab && (
            <div role="tablist" aria-label="Emoji categories" className="flex justify-between">
              {EMOJI_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={category === c.id}
                  aria-label={c.label}
                  title={c.label}
                  onClick={() => setCategory(c.id)}
                  className="grid size-8 place-items-center rounded text-ui-16 hover:bg-bg-hover aria-selected:bg-accent-soft"
                >
                  <span aria-hidden="true">{c.icon}</span>
                </button>
              ))}
            </div>
          )}
          {showTones && (
            <div role="group" aria-label="Skin tone" className="flex items-center gap-1">
              <span aria-hidden="true" className="mr-auto px-1 text-ui-12 text-fg-muted">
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
                  className="grid size-7 place-items-center rounded text-ui-15 hover:bg-bg-hover aria-pressed:bg-accent-soft aria-pressed:ring-1 aria-pressed:ring-accent"
                >
                  <span aria-hidden="true">{t.sample}</span>
                </button>
              ))}
            </div>
          )}
          {(onEmojiTab || query.trim()) && !emoji && (
            <p role="status" className="px-1 text-ui-12 text-fg-faint">
              {failed ? 'Couldn’t load emoji. Close and open again to retry.' : 'Loading emoji…'}
            </p>
          )}
          <div className="grid max-h-56 grid-cols-8 gap-0.5 overflow-y-auto">
            {shown.map((s) => (
              <button
                key={s.char + s.name}
                type="button"
                aria-label={s.name}
                title={s.name}
                onClick={() => pick(s)}
                className="grid h-9 place-items-center rounded text-ui-18 text-fg hover:bg-bg-hover"
              >
                {s.char}
              </button>
            ))}
          </div>
          <p role="status" className="sr-only">
            {inserted}
          </p>
          {query.trim() && !shown.length && (
            <p className="px-1 text-ui-12 text-fg-faint">Nothing called “{query.trim()}”.</p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

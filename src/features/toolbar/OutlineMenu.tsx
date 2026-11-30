import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ChevronDown, ListTree } from 'lucide-react'
import { useEffect, useId, useRef } from 'react'
import { outline } from '../../domain/outline'
import { PHONE_QUERY } from '../../lib/media'
import { getStore, useAppStore } from '../../store/store'
import { outlineFits, outlineMenus } from '../outline/outlineRoom'
import { phoneStore } from '../phone/phoneStore'
import { keepMovedFocus, useTapToOpen } from './toolbarStyles'

/** Show the heading at `from` in the editor, leaving preview-only so the jump is visible. */
function jumpTo(noteId: string, from: number) {
  const s = getStore().getState()
  const phone = typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches
  if (phone) phoneStore.getState().setPreview(noteId, false)
  else if (s.session.perTab[noteId]?.previewMode === 'preview')
    s.setViewState(noteId, { previewMode: 'split' })
  s.reveal(noteId, from, from)
}

/** The note's headings, indented by level; pick one to jump there. */
export function OutlineMenu({
  noteId,
  className,
  disabled,
}: {
  noteId: string
  className: string
  disabled?: boolean
}) {
  const { open, onOpenChange, trigger } = useTapToOpen()
  const pinned = useAppStore((st) => st.settings.showOutline)
  const phone = typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches
  const fits = outlineFits()
  const why = useId()
  // Read when the menu opens: no need to re-parse the note on every keystroke.
  const headings = open ? outline(getStore().getState().notes[noteId]?.content ?? '') : []
  // Opened from the note with Alt+O (see showOutlineInMenu): Esc goes back there.
  const from = useRef<Element | null>(null)
  useEffect(() => {
    if (disabled) return
    const show = () => {
      from.current = document.activeElement
      onOpenChange(true)
    }
    outlineMenus.add(show)
    return () => void outlineMenus.delete(show)
  }, [disabled, onOpenChange])
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger
        {...trigger}
        aria-label="Outline"
        title="Outline"
        disabled={disabled}
        className={className}
      >
        <ListTree size={15} strokeWidth={1.75} />
        <ChevronDown size={11} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          // The jump puts the cursor in the note: it stays there. Opened with Alt+O and closed
          // with Esc, back to where the cursor was.
          onCloseAutoFocus={(e) => {
            const back = from.current
            from.current = null
            keepMovedFocus(e)
            if (e.defaultPrevented || !(back instanceof HTMLElement) || back === document.body)
              return
            if (!back.isConnected) return
            e.preventDefault()
            back.focus()
          }}
          className="z-50 max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))] min-w-48 max-w-[min(360px,calc(100vw-16px))] overflow-y-auto rounded-md border border-border bg-bg-elev p-1 shadow-lg"
        >
          {headings.length === 0 ? (
            <p className="px-2 py-1.5 text-ui-12.5 text-fg-faint">
              No headings yet. Start a line with # to add one.
            </p>
          ) : (
            headings.map((h) => (
              <DropdownMenu.Item
                key={h.from}
                onSelect={() => jumpTo(noteId, h.from)}
                style={{ paddingLeft: `${8 + (h.level - 1) * 12}px` }}
                className={`flex min-h-8 cursor-default items-center truncate rounded py-1 pr-2 text-ui-12.5 outline-none data-[highlighted]:bg-bg-hover max-sm:min-h-11 ${
                  h.level === 1 ? 'font-medium text-fg' : 'text-fg-muted'
                }`}
              >
                {h.text}
              </DropdownMenu.Item>
            ))
          )}
          {!phone && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.CheckboxItem
                checked={pinned}
                // Too narrow for the panel: turning it on would show nothing.
                disabled={!fits}
                aria-describedby={fits ? undefined : why}
                onCheckedChange={() =>
                  getStore().getState().updateSettings({ showOutline: !pinned })
                }
                className="flex min-h-8 cursor-default items-center gap-2 rounded px-2 py-1 text-ui-12.5 text-fg-muted outline-none data-[highlighted]:bg-bg-hover data-[highlighted]:text-fg data-[disabled]:opacity-40"
              >
                <span aria-hidden className="w-3">
                  {pinned ? '✓' : ''}
                </span>
                Keep open beside the note
              </DropdownMenu.CheckboxItem>
              {!fits && (
                <p id={why} className="px-2 pb-1 pl-7 text-ui-11.5 text-fg-faint">
                  Needs a wider window
                </p>
              )}
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

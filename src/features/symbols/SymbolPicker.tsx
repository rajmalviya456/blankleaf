import * as Popover from '@radix-ui/react-popover'
import type { EditorView } from '@codemirror/view'
import { Omega } from 'lucide-react'
import { Suspense, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { CodeLoader } from '../../app/CodeLoader'
import { lazyCode } from '../../app/lazyCode'
import { useBackStackEntry } from '../phone/useBackStackEntry'
import { symbolStore } from './symbolStore'

// The symbols and the popup that shows them load the first time it opens.
const Picker = lazyCode(() => import('./SymbolPopover').then((m) => m.SymbolPopover))

/** A box that takes typed text (Find or Replace, say), but not a number box. */
export type Field = HTMLInputElement | HTMLTextAreaElement

function textField(el: Element | null): Field | null {
  const field =
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLInputElement && el.selectionStart !== null)
      ? el
      : null
  return field && !field.readOnly && !field.disabled ? field : null
}

/**
 * Toolbar button that opens the symbol picker: pick a symbol or emoji to type it at the cursor.
 * `view` is the editor of the toolbar's note (none while that note shows only its preview).
 * Opened from a text box (Find or Replace), it types there instead.
 */
export function SymbolPicker({ className, view }: { className: string; view: EditorView | null }) {
  const open = useStore(symbolStore, (s) => s.open)
  const setOpen = symbolStore.getState().setOpen
  const [seen, setSeen] = useState(open)
  if (open && !seen) setSeen(true)
  const trigger = useRef<HTMLButtonElement>(null)
  // The text box the picker was opened from, if any: what's picked goes there, not into the
  // note (over a match Find has selected), and closing goes back to it.
  const field = useRef<Field | null>(null)

  // On a phone the button can be scrolled out of sight in the toolbar row (opened from the
  // palette, say): bring it back so the picker opens beside it, on screen.
  useLayoutEffect(() => {
    if (open) trigger.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [open])
  // On a phone, Back closes the picker as Escape does, not the app.
  useBackStackEntry(open, () => setOpen(false))

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={trigger}
        aria-label="Insert symbol or emoji"
        title="Insert symbol or emoji"
        disabled={!view}
        onMouseDown={(e) => e.preventDefault()}
        // A click leaves the focus where it was (above), so a box being typed in still has it.
        onClick={() => {
          if (!open) field.current = textField(document.activeElement)
        }}
        className={className}
      >
        <Omega size={15} strokeWidth={1.75} />
      </Popover.Trigger>
      {seen && (
        <Suspense fallback={null}>
          <CodeLoader
            code={Picker}
            name="the symbol picker"
            open={open}
            close={() => {
              field.current = null
              setOpen(false)
            }}
            codeProps={{ open, view, fieldRef: field }}
          />
        </Suspense>
      )}
    </Popover.Root>
  )
}

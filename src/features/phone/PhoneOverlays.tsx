/** Renders the phone overlays that are open, in stack order. Loaded lazily by PhoneShell. */
import { useEffect } from 'react'
import { displayTitle } from '../../domain/title'
import { getStore, useAppStore } from '../../store/store'
import { ActionSheet } from './ActionSheet'
import { isTop, phoneStore, usePhone, type PhoneOverlay } from './phoneStore'
import { tabActionItems } from './tabActions'
import { TabsSheet } from './TabsSheet'
import { Library } from './Library'
import { NoteMenu } from './NoteMenu'
import { FormatSheet } from './FormatSheet'
import * as Dialog from '@radix-ui/react-dialog'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogOverlay } from '../../ui/DialogChrome'
import { ActiveSharesList } from '../share/ActiveSharesList'
import { useActiveShares } from '../share/useActiveShares'
import { useOwnedPads } from '../pad/useOwnedPads'

function SharesSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const shares = useActiveShares()
  const pads = useOwnedPads()
  const none = shares.length === 0 && pads.length === 0
  // The last share and live pad ended (or none existed): leave the Back stack along with the
  // screen.
  useEffect(() => {
    if (open && none) phoneStore.getState().remove('shares')
  }, [open, none])
  return (
    <Dialog.Root open={open && !none} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface aria-describedby={undefined} className="fixed left-1/2 top-1/4 w-80 px-2">
          <Dialog.Title className="px-3 pb-1 text-ui-12 font-semibold uppercase tracking-wider text-fg-faint">
            Active shares
          </Dialog.Title>
          <ActiveSharesList shares={shares} pads={pads} />
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const has = (stack: PhoneOverlay[], o: PhoneOverlay) => stack.some((x) => x === o)

export default function PhoneOverlays() {
  const stack = usePhone((p) => p.stack)
  /** Close `o` if it's on top (Escape / drag / outside tap only ever target the top one). */
  const closer = (o: PhoneOverlay) => () => {
    if (isTop(phoneStore.getState().stack, o)) phoneStore.getState().close()
  }
  const actions = stack.filter(
    (o): o is Extract<PhoneOverlay, { kind: 'tabActions' | 'noteActions' }> =>
      typeof o === 'object' && o.kind !== 'app' && o.kind !== 'layer',
  )

  // A tab's actions sheet whose tab was closed or trashed elsewhere leaves the Back stack too.
  const gone = useAppStore((s) =>
    actions
      .filter((o) => {
        const n = s.notes[o.noteId]
        return !n || n.deletedAt !== null || !s.session.openTabIds.includes(o.noteId)
      })
      .map((o) => o.noteId)
      .join(','),
  )
  useEffect(() => {
    if (!gone) return
    const ids = new Set(gone.split(','))
    for (const o of phoneStore.getState().stack)
      if (typeof o === 'object' && o.kind === 'tabActions' && ids.has(o.noteId))
        phoneStore.getState().remove(o)
  }, [gone])

  return (
    <>
      <Library open={has(stack, 'library')} onClose={closer('library')} />
      <TabsSheet open={has(stack, 'tabs')} onClose={closer('tabs')} />
      <SharesSheet open={has(stack, 'shares')} onClose={closer('shares')} />
      <NoteMenu open={has(stack, 'menu')} onClose={closer('menu')} />
      <FormatSheet open={has(stack, 'format')} onClose={closer('format')} />
      {actions.map((o) => {
        const note = getStore().getState().notes[o.noteId]
        if (!note || gone.split(',').includes(o.noteId)) return null
        return (
          <ActionSheet
            key={`${o.kind}:${o.noteId}`}
            open
            title={displayTitle(note)}
            items={o.kind === 'tabActions' ? tabActionItems(o.noteId) : []}
            onClose={closer(o)}
          />
        )
      })}
    </>
  )
}

import * as Dialog from '@radix-ui/react-dialog'
import type { Settings } from '../../domain/types'
import { getStore, useAppStore } from '../../store/store'
import { AboutSection } from './sections/AboutSection'
import { AppearanceSection } from './sections/AppearanceSection'
import { DataSection } from './sections/DataSection'
import { EditorSection } from './sections/EditorSection'
import { DialogSurface } from '../../ui/DialogSurface'
import { DialogHeader, DialogOverlay } from '../../ui/DialogChrome'

/** Settings sheet (⌘,). Every change applies live and is saved. */
export function SettingsDialog() {
  const open = useAppStore((s) => s.ui.settingsOpen)
  const settings = useAppStore((s) => s.settings)
  const update = (p: Partial<Settings>) => getStore().getState().updateSettings(p)
  const setOpen = (o: boolean) => getStore().getState().setUi({ settingsOpen: o })

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <DialogOverlay />
        <DialogSurface
          aria-describedby={undefined}
          className="fixed left-1/2 top-[8vh] z-50 flex max-h-[84vh] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-col rounded-xl border border-border bg-bg-elev shadow-2xl outline-none"
        >
          <DialogHeader closeLabel="Close settings">Settings</DialogHeader>
          <div className="space-y-5 overflow-y-auto px-4 py-4">
            <AppearanceSection settings={settings} update={update} />
            <EditorSection settings={settings} update={update} />
            <DataSection settings={settings} update={update} />
            <AboutSection />
          </div>
        </DialogSurface>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

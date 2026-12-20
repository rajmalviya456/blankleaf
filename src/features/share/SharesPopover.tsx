import * as Popover from '@radix-ui/react-popover'
import type { ComponentProps } from 'react'
import { ActiveSharesList } from './ActiveSharesList'

/** What the status bar's “Sharing N notes” opens (SharesIndicator), downloaded the first time. */
export function SharesPopover(props: ComponentProps<typeof ActiveSharesList>) {
  return (
    <Popover.Portal>
      <Popover.Content
        side="top"
        align="end"
        sideOffset={6}
        aria-label="Active shares"
        role="dialog"
        className="z-50 max-h-[var(--radix-popover-content-available-height)] w-80 overflow-y-auto rounded-lg border border-border bg-bg-elev shadow-xl outline-none"
      >
        <div className="border-b border-border px-3 py-2 text-ui-11 font-semibold uppercase tracking-wider text-fg-faint">
          Active shares
        </div>
        <ActiveSharesList {...props} />
      </Popover.Content>
    </Popover.Portal>
  )
}

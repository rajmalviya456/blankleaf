import { useEffect, useState } from 'react'
import { platform } from '../../lib/platform'
import { useIsPhone, useIsTouch } from '../../lib/media'
import { getStore } from '../../store/store'

/** Brief "how to get out" hint shown when zen mode starts. */
export function ZenExitHint() {
  const phone = useIsPhone()
  const touch = useIsTouch()
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const t = setTimeout(() => setVisible(false), 1800)
    return () => clearTimeout(t)
  }, [])
  // Phones and tablets have no Esc key (and iPhones no full screen to leave): keep a tappable
  // way out on screen, clear of the notch.
  if (phone || touch)
    return (
      <button
        type="button"
        onClick={() => getStore().getState().toggleZen()}
        className="fixed right-[calc(env(safe-area-inset-right)+0.75rem)] top-[calc(env(safe-area-inset-top)+8px)] z-30 h-11 rounded-full border border-border bg-bg-elev/90 px-4 text-ui-14 text-fg-muted shadow"
      >
        Exit zen
      </button>
    )
  return (
    <div
      aria-live="polite"
      className={[
        'pointer-events-none fixed left-1/2 top-4 z-30 -translate-x-1/2 rounded-full border border-border bg-bg-elev/90 px-3 py-1 text-ui-11.5 text-fg-muted shadow transition-opacity duration-500',
        visible ? 'opacity-100' : 'opacity-0',
      ].join(' ')}
    >
      Press Esc or {platform() === 'mac' ? '⌘.' : 'Ctrl+.'} to exit zen
    </div>
  )
}

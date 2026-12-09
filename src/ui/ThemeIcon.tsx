import { Monitor, Moon, Sun, type LucideProps } from 'lucide-react'
import type { ThemePref } from '../lib/theme'

const ICONS = { system: Monitor, light: Sun, dark: Moon } as const

/** The theme toggle's icon: what is chosen, so each step of the cycle shows a change. */
export function ThemeIcon({ pref, ...props }: { pref: ThemePref } & LucideProps) {
  const Icon = ICONS[pref]
  return <Icon aria-hidden="true" data-theme-icon={pref} {...props} />
}

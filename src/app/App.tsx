import { useUpdateNotice } from '../features/about/useUpdateNotice'
import { UnpinPrompt } from '../features/tabs/UnpinPrompt'
import { Settings as SettingsIcon } from 'lucide-react'
import { ThemeIcon } from '../ui/ThemeIcon'
import {
  Component,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type CSSProperties,
} from 'react'
import { useStore } from 'zustand'
import { importStore } from '../features/backup/importStore'
import { backupPasswordStore } from '../features/backup/backupPasswordStore'
import { shareStore } from '../features/share/shareStore'
import { padStore } from '../features/pad/padStore'
import { useZenFullscreen } from './layout/useZenFullscreen'
import { compareStore } from '../features/compare/compareStore'
import { historyStore } from '../features/history/historyStore'
import { PaletteLoading } from '../features/palette/PaletteLoading'
import { printStore } from '../features/print/printStore'
import { tagsStore } from '../features/tags/tagsStore'
import { lockStore } from '../features/lock/lockStore'
import { goalStore } from '../features/goal/goalStore'
import { voiceStore } from '../features/voice/voice'
import { useGlobalShortcuts } from '../commands/useGlobalShortcuts'
import { DropZone } from '../features/backup/DropZone'
import { useBackupReminder } from '../features/backup/useBackupReminder'
import {
  applySettingsToDocument,
  nextThemePref,
  type ThemePref,
  onSystemThemeChange,
  systemPrefersDark,
} from '../lib/theme'
import { platform } from '../lib/platform'
import { formatShortcut } from '../lib/shortcuts'
import { getStore, useAppStore, type UiState } from '../store/store'
import { takePendingSubmit } from '../features/palette/pendingQuery'
import { refocus } from '../ui/refocus'
import { Toaster } from '../ui/Toaster'
import { useIsPhone, useIsTouch } from '../lib/media'
import { PhoneShell } from '../features/phone/PhoneShell'
import { DropStaleTagFilter } from '../features/sidebar/NotesList'
import { useKeyboardClearance } from '../features/phone/useKeyboardInset'
import { EditorArea } from './layout/EditorArea'
import { Rail } from './layout/Rail'
import { SidePanel } from './layout/SidePanel'
import { StatusBar } from './layout/StatusBar'
import { TabBar } from './layout/TabBar'
import { ZenExitHint } from './layout/ZenExitHint'
import { CodeLoadError, couldntOpen, failedTry, lazyCode, type LazyCode } from './lazyCode'
import { focusIsFree } from '../ui/focusIsFree'

interface LazyDialog extends LazyCode {
  /** As the person knows it: “Couldn’t open Settings”. */
  name: string
  close: () => void
}

const lazyDialog = (
  name: string,
  load: () => Promise<ComponentType<object>>,
  close: () => void,
): LazyDialog => ({ name, close, ...lazyCode(load) })

interface LoaderProps {
  dialog: LazyDialog
  open: boolean
}
interface LoaderState {
  error: unknown
  open: boolean
}

/**
 * Shows a dialog once its code has downloaded. If the download fails, the rest of the app carries
 * on: a message says so, the dialog closes, and opening it again downloads it again. If that
 * fails too while online, the message offers a reload.
 */
class DialogLoader extends Component<LoaderProps, LoaderState> {
  state: LoaderState = { error: null, open: this.props.open }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  static getDerivedStateFromProps(props: LoaderProps, state: LoaderState) {
    if (props.open === state.open) return null
    // Opened again after a failed download: try again.
    return props.open && state.error instanceof CodeLoadError
      ? { open: true, error: null }
      : { open: props.open }
  }

  componentDidCatch(error: unknown) {
    if (!(error instanceof CodeLoadError)) return
    const { dialog, open } = this.props
    console.error(`Blankleaf: ${dialog.name} didn’t download`, error.cause)
    const reload = failedTry(dialog)
    // Closed while it was downloading: nothing to say.
    if (!open) return
    dialog.close()
    couldntOpen(dialog, dialog.name, reload)
    // A stand-in shown while it loaded (the command palette's) had taken the focus.
    if (focusIsFree()) refocus(error.opener)
  }

  render() {
    const { error } = this.state
    // Something wrong inside the dialog rather than a download: the app's own boundary handles it.
    if (error && !(error instanceof CodeLoadError)) throw error
    if (error) return null
    const { Code } = this.props.dialog
    return <Code />
  }
}

const closeUi = (p: Partial<UiState>) => () => getStore().getState().setUi(p)

// Dialogs load on first open so they don't weigh on startup.
const SettingsDialog = lazyDialog(
  'Settings',
  () => import('../features/settings/SettingsDialog').then((m) => m.SettingsDialog),
  closeUi({ settingsOpen: false }),
)
const ShortcutsSheet = lazyDialog(
  'Keyboard shortcuts',
  () => import('../features/help/ShortcutsSheet').then((m) => m.ShortcutsSheet),
  closeUi({ shortcutsOpen: false }),
)
const loadPalette = () => import('../features/palette/CommandPalette')
const CommandPalette = lazyDialog(
  'the command palette',
  () => loadPalette().then((m) => m.CommandPalette),
  () => {
    // An Enter typed while it loaded mustn't run a command the next time it opens.
    takePendingSubmit()
    getStore().getState().setUi({ paletteOpen: false })
  },
)
const ShareDialog = lazyDialog(
  'Share',
  () => import('../features/share/ShareDialog').then((m) => m.ShareDialog),
  () => shareStore.getState().close(),
)
const StartPadDialog = lazyDialog(
  'Live pad',
  () => import('../features/pad/StartPadDialog').then((m) => m.StartPadDialog),
  () => padStore.getState().close(),
)
const WhatsNewDialog = lazyDialog(
  'What’s new',
  () => import('../features/about/WhatsNewDialog').then((m) => m.WhatsNewDialog),
  closeUi({ whatsNewOpen: false }),
)
const AboutDialog = lazyDialog(
  'About Blankleaf',
  () => import('../features/about/AboutDialog').then((m) => m.AboutDialog),
  closeUi({ aboutOpen: false }),
)
const CompareDialog = lazyDialog(
  'Compare',
  () => import('../features/compare/CompareDialog').then((m) => m.CompareDialog),
  () => compareStore.getState().close(),
)
const HistoryDialog = lazyDialog(
  'Version history',
  () => import('../features/history/HistoryDialog').then((m) => m.HistoryDialog),
  () => historyStore.getState().close(),
)
const PrintView = lazyDialog(
  'Print',
  () => import('../features/print/PrintView').then((m) => m.PrintView),
  () => printStore.getState().close(),
)
const TagsDialog = lazyDialog(
  'Tags',
  () => import('../features/tags/TagsDialog').then((m) => m.TagsDialog),
  () => tagsStore.getState().close(),
)
const LockDialog = lazyDialog(
  'Lock with password',
  () => import('../features/lock/LockDialog').then((m) => m.LockDialog),
  () => lockStore.getState().close(),
)
const WordGoalDialog = lazyDialog(
  'Word goal',
  () => import('../features/goal/WordGoalDialog').then((m) => m.WordGoalDialog),
  () => goalStore.getState().close(),
)
const VoiceConsentDialog = lazyDialog(
  'Voice typing',
  () => import('../features/voice/VoiceConsentDialog').then((m) => m.VoiceConsentDialog),
  () => voiceStore.setState({ consentOpen: false }),
)
const BackupPasswordDialog = lazyDialog(
  'Backup password',
  () => import('../features/backup/BackupPasswordDialog').then((m) => m.BackupPasswordDialog),
  // Whatever asked for it (an export, say) carries on as if it had been cancelled.
  () => backupPasswordStore.getState().answer('cancel'),
)
const ImportDialog = lazyDialog(
  'Import backup',
  () => import('../features/backup/ImportDialog').then((m) => m.ImportDialog),
  () => importStore.getState().close(),
)

/** Mount each dialog the first time it opens, then keep it (so closing animations/state work). */
function Dialogs() {
  const palette = useAppStore((s) => s.ui.paletteOpen)
  const settings = useAppStore((s) => s.ui.settingsOpen)
  const shortcuts = useAppStore((s) => s.ui.shortcutsOpen)
  const about = useAppStore((s) => s.ui.aboutOpen)
  const whatsNew = useAppStore((s) => s.ui.whatsNewOpen)
  const importing = useStore(importStore, (s) => s.open)
  const backupPassword = useStore(backupPasswordStore, (s) => s.asking !== null)
  const sharing = useStore(shareStore, (s) => s.dialogNoteId !== null)
  const padDialog = useStore(padStore, (s) => s.dialog !== null)
  const history = useStore(historyStore, (s) => s.noteId !== null)
  const comparing = useStore(compareStore, (s) => s.noteId !== null)
  const printing = useStore(printStore, (s) => s.noteId !== null)
  const tagging = useStore(tagsStore, (s) => s.noteId !== null)
  const locking = useStore(lockStore, (s) => s.noteId !== null)
  const goal = useStore(goalStore, (s) => s.noteId !== null)
  const voice = useStore(voiceStore, (s) => s.consentOpen)
  const [seen, setSeen] = useState({
    voice,
    goal,
    locking,
    tagging,
    printing,
    history,
    comparing,
    palette,
    settings,
    shortcuts,
    about,
    whatsNew,
    importing,
    sharing,
    padDialog,
    backupPassword,
  })
  if (
    (palette && !seen.palette) ||
    (settings && !seen.settings) ||
    (shortcuts && !seen.shortcuts) ||
    (about && !seen.about) ||
    (whatsNew && !seen.whatsNew) ||
    (importing && !seen.importing) ||
    (sharing && !seen.sharing) ||
    (padDialog && !seen.padDialog) ||
    (history && !seen.history) ||
    (comparing && !seen.comparing) ||
    (printing && !seen.printing) ||
    (tagging && !seen.tagging) ||
    (locking && !seen.locking) ||
    (goal && !seen.goal) ||
    (voice && !seen.voice) ||
    (backupPassword && !seen.backupPassword)
  ) {
    setSeen({
      voice: seen.voice || voice,
      goal: seen.goal || goal,
      locking: seen.locking || locking,
      tagging: seen.tagging || tagging,
      printing: seen.printing || printing,
      history: seen.history || history,
      comparing: seen.comparing || comparing,
      palette: seen.palette || palette,
      settings: seen.settings || settings,
      shortcuts: seen.shortcuts || shortcuts,
      about: seen.about || about,
      whatsNew: seen.whatsNew || whatsNew,
      importing: seen.importing || importing,
      sharing: seen.sharing || sharing,
      padDialog: seen.padDialog || padDialog,
      backupPassword: seen.backupPassword || backupPassword,
    })
  }
  return (
    <Suspense fallback={null}>
      {seen.palette && (
        <Suspense fallback={palette ? <PaletteLoading /> : null}>
          <DialogLoader dialog={CommandPalette} open={palette} />
        </Suspense>
      )}
      {seen.shortcuts && <DialogLoader dialog={ShortcutsSheet} open={shortcuts} />}
      {seen.settings && <DialogLoader dialog={SettingsDialog} open={settings} />}
      {seen.about && <DialogLoader dialog={AboutDialog} open={about} />}
      {seen.whatsNew && <DialogLoader dialog={WhatsNewDialog} open={whatsNew} />}
      {seen.importing && <DialogLoader dialog={ImportDialog} open={importing} />}
      {seen.backupPassword && <DialogLoader dialog={BackupPasswordDialog} open={backupPassword} />}
      {seen.sharing && <DialogLoader dialog={ShareDialog} open={sharing} />}
      {seen.padDialog && <DialogLoader dialog={StartPadDialog} open={padDialog} />}
      {seen.history && <DialogLoader dialog={HistoryDialog} open={history} />}
      {seen.comparing && <DialogLoader dialog={CompareDialog} open={comparing} />}
      {seen.printing && <DialogLoader dialog={PrintView} open={printing} />}
      {seen.tagging && <DialogLoader dialog={TagsDialog} open={tagging} />}
      {seen.locking && <DialogLoader dialog={LockDialog} open={locking} />}
      {seen.goal && <DialogLoader dialog={WordGoalDialog} open={goal} />}
      {seen.voice && <DialogLoader dialog={VoiceConsentDialog} open={voice} />}
    </Suspense>
  )
}

/** As Settings and the phone Library name them. */
const THEME_NAMES: Record<ThemePref, string> = { system: 'System', light: 'Light', dark: 'Dark' }

const iconButton =
  'grid size-7 place-items-center rounded-md text-fg-muted hover:bg-bg-hover hover:text-fg'

export function App() {
  const settings = useAppStore((s) => s.settings)
  const [systemDark, setSystemDark] = useState(systemPrefersDark)

  useEffect(() => onSystemThemeChange(setSystemDark), [])
  useEffect(() => applySettingsToDocument(settings, systemDark), [settings, systemDark])
  // The palette is the most used dialog: fetch its code once the app is idle, so ⌘K opens at once.
  useEffect(() => {
    const t = setTimeout(() => void loadPalette().catch(() => undefined), 2000)
    return () => clearTimeout(t)
  }, [])

  useGlobalShortcuts()
  useBackupReminder()
  useUpdateNotice()
  const zen = useAppStore((s) => s.session.zen)
  const phone = useIsPhone()
  useZenFullscreen(!phone)

  return (
    <>
      {phone ? <PhoneShell /> : <LaptopLayout zen={zen} />}
      {/* After the layout, the same for both: turning the phone keeps an open dialog, and what's
          typed in it. Narrow windows (tablet split screen) can still drop files onto the note. */}
      <Dialogs />
      <DropZone />
      <Toaster />
      {/* Tags change while no notes list shows: a phone's Library closed, zen mode. */}
      <DropStaleTagFilter />
    </>
  )
}

/** Tabs, rail, panels, the note and the status bar: everything but the phone's layout. */
function LaptopLayout({ zen }: { zen: boolean }) {
  const settings = useAppStore((s) => s.settings)
  const s = () => getStore().getState()
  // Tablets (and phones held sideways) type on the screen: the status bar and the cursor line
  // stay above the keyboard, as on phones.
  const kb = useKeyboardClearance(useIsTouch())
  return (
    // A phone held sideways gets this layout too, edge to edge: clear of the notch on either side
    // and, with the status bar hidden in zen mode, of the home bar. The strips beside the notch
    // take the bars' colour. Insets are 0 everywhere else.
    <div
      data-testid="app-root"
      style={{ '--kb': `${kb}px` } as CSSProperties}
      className={`flex h-dvh w-dvw flex-col overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] ${
        zen
          ? 'pb-[max(env(safe-area-inset-bottom),var(--kb,0px))]'
          : 'bg-bg-sunken pb-[var(--kb,0px)]'
      }`}
    >
      {!zen && (
        <TabBar
          actions={
            <>
              <button
                type="button"
                aria-label={`Command palette ${formatShortcut({ code: 'KeyK', mod: true }, platform())}`}
                title="Command palette"
                onClick={() => s().setUi({ paletteOpen: true, paletteMode: 'commands' })}
                className="mr-1 rounded-md border border-border px-1.5 py-0.5 text-ui-11 text-fg-muted hover:bg-bg-hover hover:text-fg"
              >
                {formatShortcut({ code: 'KeyK', mod: true }, platform())}
              </button>
              <button
                type="button"
                aria-label={`Theme: ${THEME_NAMES[settings.theme]}`}
                title={`Theme: ${THEME_NAMES[settings.theme]}`}
                onClick={() => s().updateSettings({ theme: nextThemePref(settings.theme) })}
                className={iconButton}
              >
                <ThemeIcon pref={settings.theme} size={15} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Settings"
                title="Settings"
                onClick={() => s().setUi({ settingsOpen: true })}
                className={iconButton}
              >
                <SettingsIcon size={15} strokeWidth={1.75} />
              </button>
            </>
          }
        />
      )}
      <div className="relative flex min-h-0 flex-1">
        {!zen && <Rail />}
        {!zen && <SidePanel />}
        <EditorArea />
      </div>
      {!zen && <StatusBar />}
      {zen && <ZenExitHint />}
      {/* Outside the tab bar, so closing a pinned tab asks even in zen mode. */}
      <UnpinPrompt />
    </div>
  )
}

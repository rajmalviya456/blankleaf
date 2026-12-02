import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { AppErrorBoundary } from './app/AppErrorBoundary'
import { exportAll, preloadBackupActions } from './features/backup/backupActions'
import { initMeta } from './features/backup/meta'
import {
  openLaunchedFiles,
  runLaunchShortcut,
  takeLaunchShortcut,
  takeSharedNote,
} from './features/launch/launch'
import { setupPwa } from './pwa'
import { startSync, type Sync } from './features/sync/sync'
import { lazyShareHost } from './features/share/lazyShareHost'
import { SHARE_HASH_PREFIX } from './features/share/link'
import { takeShareEntry } from './features/share/shareEntry'
import { showShareLoadFailed } from './features/share/shareLoadFailed'
import { setShareHost } from './features/share/shareStore'
import { closePadsLazily } from './features/pad/closePadsLazily'
import { configurePads, lazyPadHost, resumePads } from './features/pad/padStore'
import type { PadLinkParts } from './features/pad/link'
import { mayJoinPad, PAD_HASH_PREFIX } from './features/pad/padEntryGate'
import { stopSharesOfDeletedNotes } from './features/share/stopSharesOfDeletedNotes'
import { setPersistentStorageStatus } from './lib/storageStatus'
import { applySettingsToDocument, savedTheme, systemPrefersDark } from './lib/theme'
import { DEFAULT_SETTINGS } from './domain/defaults'
import type { Note } from './domain/types'
import { bootstrap, requestPersistentStorage } from './store/bootstrap'
import { registerMemoryJournal, registerStorage } from './store/dataReset'
import { isFreshVisit, startOnBlankLeaf } from './store/freshStart'
import { startMemoryJournal } from './store/memoryJournal'
import { startPersistence } from './store/persistence'
import { createAppStore, getStore, initStore } from './store/store'
import './styles/index.css'
import { toast } from './ui/toast'
import { renameStorageKeys } from './lib/renameStorageKeys'

// Before anything reads storage: carry over keys saved under the app's old name.
renameStorageKeys()

const rootEl = () => {
  const root = document.getElementById('root')
  if (!root) throw new Error('Missing #root element')
  return root
}

/** Start the full app. `addNote` (from "Save to my notes") is added and opened after boot. */
export async function bootApp(opts: { addNote?: Partial<Note> } = {}): Promise<void> {
  const root = rootEl()
  const boot = await bootstrap(Date.now())
  const store = initStore(createAppStore(boot.state))
  initMeta(boot.meta)

  if (boot.db) {
    let sync: Sync | null = null
    const persistence = startPersistence(store, boot.db, {
      // With several windows open, only the most recently used one owns the saved tab session.
      shouldPersistSession: () => sync?.ownsSession() ?? true,
      // Words from the last close a full disk kept out of storage: saved from here.
      unsaved: boot.unsaved,
    })
    if (typeof BroadcastChannel !== 'undefined') sync = startSync(store, boot.db, persistence)
    // Unsaved words of a window that closed too soon, just replayed: the windows open take them in.
    sync?.announceWrites(boot.replayed)
    registerStorage(boot.db, persistence, sync ? () => sync?.announceCleared() : null)
    const db = boot.db
    const appUrl = new URL(import.meta.env.BASE_URL, location.origin).href
    // Link sharing: resume serving any shares that are still running. Its code loads just after
    // the app (PeerJS only once a share is served).
    const shareHost = lazyShareHost(() =>
      Promise.all([import('./features/share/host'), import('./features/share/pickTransport')]).then(
        ([{ createShareHost }, { pickTransport }]) =>
          createShareHost({ db, transport: pickTransport(), appUrl }),
      ),
    )
    setShareHost(shareHost)
    // Live pads: their code (Yjs, PeerJS) loads only when a pad is started, joined or opened, or
    // below, when this browser has a pad to serve again.
    configurePads({ db, store, persistence, appUrl })
    // Trashed or deleted pad notes close their pads (its code loads once a note has a pad).
    closePadsLazily(store, lazyPadHost)
    stopSharesOfDeletedNotes(store, shareHost)
    // A locked note's earlier versions or links that couldn't go before (storage full, a
    // crash mid-lock): try again at every start, before anything serves them.
    const locked = Object.values(store.getState().notes).filter((n) => n.locked)
    // Loaded only then: the lock code isn't part of what every start needs.
    if (locked.length)
      void import('./features/lock/lockNote').then((m) =>
        m.removeLeftovers(locked.map((n) => n.id)),
      )
    // Its code may fail to download (offline, or a newer deploy): tried once more a little later.
    const resumeShares = (again: boolean): Promise<void> =>
      shareHost.resume().catch((e: unknown) => {
        console.error('Blankleaf: couldn’t resume shares', e)
        if (again) setTimeout(() => void resumeShares(false), 5000)
      })
    void resumeShares(true)
    // A live pad, or a closed one whose close this browser still answers with: served again.
    resumePads().catch((e: unknown) => console.error('Blankleaf: couldn’t resume live pads', e))
    // Its code loads after the app: the first save comes later anyway.
    void import('./features/backup/folderBackup').then((m) => m.startFolderBackup(store, db))
    // Backup and import load after the app is up, so a click on them doesn't wait.
    preloadBackupActions()
  } else {
    store.getState().setSaveStatus('error', boot.error)
    registerMemoryJournal(startMemoryJournal(store))
    toast(`${boot.error} Back up your notes before closing this tab.`, {
      tone: 'error',
      durationMs: 0,
      action: { label: 'Back up now', run: () => void exportAll() },
    })
  }

  if (opts.addNote) store.getState().newNote(opts.addNote)
  else if (!boot.firstRun && isFreshVisit()) startOnBlankLeaf(store)

  createRoot(root).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  )

  if (import.meta.env.PROD) setupPwa()

  // Ask the browser not to evict our data under storage pressure.
  void requestPersistentStorage().then(setPersistentStorageStatus)
}

/**
 * A share link (#/s/…) opens the lightweight recipient view without booting the app, so no
 * notes or settings are written until the recipient chooses Save or Go to my notes. A reload
 * comes back to that view: the link waits in this tab's session storage (see shareEntry).
 */
async function main() {
  // A pad link (#/p/…) boots the app, then asks to join: the pad becomes one of the guest's notes.
  // Reading it loads only when there may be one.
  let padUnloaded = false
  const pad = mayJoinPad()
    ? await import('./features/pad/padEntry').then(
        (m) => m.takePadEntry(),
        (e: unknown) => {
          console.error('Blankleaf: the pad link reader failed to load', e)
          padUnloaded = true
          return null
        },
      )
    : null
  // A pad link whose reader didn't load still isn't a share; a share link wins over a pad link
  // this tab only kept.
  const share =
    pad || (padUnloaded && location.hash.startsWith(PAD_HASH_PREFIX)) ? null : takeShareEntry()
  if (!share) {
    const shared = takeSharedNote()
    const shortcut = takeLaunchShortcut()
    await bootApp(shared ? { addNote: shared } : {})
    if (shortcut) runLaunchShortcut(shortcut, getStore())
    openLaunchedFiles()
    if (pad) openJoinPad(pad)
    else if (padUnloaded) padLinkFailed()
    return
  }
  // The person's own theme, without saving anything: their settings load only if they open the app.
  applySettingsToDocument(
    { ...DEFAULT_SETTINGS, theme: savedTheme() ?? DEFAULT_SETTINGS.theme },
    systemPrefersDark(),
    false,
  )
  const page = await import('./features/share/sharePage').catch((e: unknown) => {
    console.error('Blankleaf: the share page failed to load', e)
    return null
  })
  // Its code didn't download (a flaky connection, or a deploy since the link was opened): say
  // so, rather than leave the first paint up with the link already out of the address bar.
  if (!page) return showShareLoadFailed(rootEl(), () => void bootApp())
  page.showSharePage(rootEl(), share, (addNote) => void bootApp({ addNote }))
}

/** The join view loads only now (Yjs and PeerJS with it, once the host loads). */
function openJoinPad(entry: PadLinkParts | 'invalid') {
  import('./features/pad/joinPadPage').then(
    (m) => m.showJoinPad(entry),
    (e: unknown) => {
      console.error('Blankleaf: the join view failed to load', e)
      padLinkFailed()
    },
  )
}

function padLinkFailed() {
  toast('Couldn’t open the live pad link. Reload the page to try again.', { tone: 'error' })
}

// A share or pad link pasted into an already-open Blankleaf tab only changes the hash; reload so
// it goes through its entry point (and the key leaves the address bar). A cut-off one too: the
// page then says the link is incomplete.
window.addEventListener('hashchange', () => {
  const { hash } = location
  if (hash.startsWith(SHARE_HASH_PREFIX) || hash.startsWith(PAD_HASH_PREFIX)) location.reload()
})

void main()

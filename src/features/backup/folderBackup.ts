/**
 * Automatic backup: keeps a backup file up to date in a folder the user picks, so notes survive
 * cleared browser data. Offered wherever the browser has the File System Access API.
 *
 * Each browser writes files of its own, named with an id it keeps with its notes, so two browsers
 * saving to one folder (a synced Dropbox or OneDrive one, say) never replace each other's notes:
 * blankleaf-backup-latest-<id>.json, plus one dated blankleaf-auto-<id> copy per day (its newest
 * seven are kept), so a mistake today can't overwrite yesterday's safety net.
 */
import type { StoreApi } from 'zustand'
import type { BlankleafDB } from '../../db/db'
import { putKv } from '../../db/notesRepo'
import type { Note } from '../../domain/types'
import { isDomError } from '../../lib/errors'
import { getStore, type AppStore } from '../../store/store'
import { dismissByKey, toast } from '../../ui/toast'
import { buildBackupFile, importFileList } from './actions'
import { backupFileName, looksLikeBackup, type BackupVersion } from './backup'
import {
  backupSalt,
  decryptBackup,
  encryptBackup,
  isEncryptedBackup,
  type BackupKey,
} from './backupCrypto'
import { getBackupKey, onBackupKeyChange } from './backupKey'
import { backupPasswordStore } from './backupPasswordStore'
import { folderBackupStore, type FolderBackupState } from './folderBackupStore'
import { getLastBackupAt, markBackedUp } from './meta'
import { isWelcome } from './reminder'

export { folderBackupStore, type FolderStatus } from './folderBackupStore'

export const DAILY_COPIES = 7
/** A save waits this long after the first change since the last one… */
export const SAVE_DELAY_MS = 30_000
/**
 * …and then for typing to pause this long: making a big backup holds the page up for a moment,
 * which goes unnoticed between keystrokes, not during them.
 */
export const SAVE_PAUSE_MS = 2_000
/** Typing on and on without a pause, it saves anyway after this many delays. */
const LONGEST_WAIT = 4
export const FOLDER_CHANNEL = 'blankleaf-backup-folder'

/** This browser's id in its file names (see installId). Until that's read, one for this tab. */
let install = crypto.randomUUID().slice(0, 8)
export const latestFile = () => `blankleaf-backup-latest-${install}.json`
/** This browser's backup already in the folder when it was chosen is kept here. */
export const previousFile = () => `blankleaf-backup-previous-${install}.json`
// Its own name: backups exported by hand into the same folder are never touched.
export const dailyFile = (now: number) =>
  backupFileName(now).replace('blankleaf-backup-', `blankleaf-auto-${install}-`)
const isDailyFile = (name: string) =>
  new RegExp(`^blankleaf-auto-${install}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(name)
const INSTALL_ID = /^[a-z0-9]+$/

/**
 * Before each browser had files of its own, every one wrote these. They're still looked after
 * (encrypted, cleaned of locked notes) and offered for restoring, but never written or deleted.
 */
export const OLD_LATEST_FILE = 'blankleaf-backup-latest.json'
const OLD_PREVIOUS_FILE = 'blankleaf-backup-previous.json'
const OLD_DAILY_FILE = /^blankleaf-auto-\d{4}-\d{2}-\d{2}\.json$/
/** Any browser's latest backup, or the old shared one: what a new browser is offered. */
const ANY_LATEST_FILE = /^blankleaf-backup-latest(-[a-z0-9]+)?\.json$/

type Permission = 'granted' | 'denied' | 'prompt'
interface Writable {
  write(text: string): Promise<void>
  close(): Promise<void>
}
export interface BackupFolder {
  name: string
  queryPermission(o: { mode: 'readwrite' }): Promise<Permission>
  requestPermission(o: { mode: 'readwrite' }): Promise<Permission>
  getFileHandle(
    name: string,
    o: { create: boolean },
  ): Promise<{ createWritable(): Promise<Writable>; getFile(): Promise<File> }>
  removeEntry(name: string): Promise<void>
  keys(): AsyncIterable<string>
}

/**
 * How Back up now or Resume went, for the setting to say: saved; nothing worth saving yet; the
 * browser's permission refused; the folder gone, or no longer open to Blankleaf; or another
 * problem (it tries again by itself).
 */
export type SaveResult = 'saved' | 'nothing' | 'refused' | 'cantWrite' | 'failed'
export const CANT_WRITE = 'Blankleaf can’t write to that folder — choose it again.'

const picker = () =>
  (
    window as unknown as {
      showDirectoryPicker?(o: { mode: 'readwrite'; id: string }): Promise<BackupFolder>
    }
  ).showDirectoryPicker

/** Where the chosen folder is remembered. Replaceable in tests. */
export interface FolderMemory {
  load(): Promise<BackupFolder | null>
  save(folder: BackupFolder | null): Promise<void>
}

const dbMemory = (db: BlankleafDB): FolderMemory => ({
  load: async () => ((await db.kv.get('backupFolder'))?.value as BackupFolder | undefined) ?? null,
  save: async (folder) => {
    if (folder) await putKv(db, 'backupFolder', folder)
    else await db.kv.delete('backupFolder')
  },
})

let memory: FolderMemory | null = null
let folder: BackupFolder | null = null
let timer: ReturnType<typeof setTimeout> | undefined
/** When the first change the waiting save is for was made. */
let since = 0
let dirty = false
let delay = SAVE_DELAY_MS
let writing: Promise<void> | null = null
let channel: BroadcastChannel | null = null
/** A save failed and said so: the tries after it say nothing more until one works. */
let saidFailed = false

/** What's said while it's paused: one at a time, and taken away once it's on again, or off. */
const PAUSED = 'backup-paused'

const set = (patch: Partial<FolderBackupState>) => {
  if (patch.status && patch.status !== 'paused') dismissByKey(PAUSED)
  folderBackupStore.setState(patch)
}

async function writeFile(target: BackupFolder, name: string, text: string): Promise<void> {
  const file = await target.getFileHandle(name, { create: true })
  const out = await file.createWritable()
  await out.write(text) // The browser swaps the file in only when it closes.
  await out.close()
}

/** Only this browser's own copies: another browser's are its to keep. */
async function pruneDailyCopies(target: BackupFolder): Promise<void> {
  const daily: string[] = []
  for await (const name of target.keys()) if (isDailyFile(name)) daily.push(name)
  const old = daily.sort().slice(0, Math.max(0, daily.length - DAILY_COPIES))
  await Promise.all(old.map((name) => target.removeEntry(name)))
}

/** An empty app, or one showing only the Welcome note, must never replace a good backup. */
/** Anything but the welcome note, as it came or with its boxes ticked (Trash counts too). */
const hasSomethingToSave = () =>
  Object.values(getStore().getState().notes).some(
    (n) => n.locked || (n.content.trim() && !isWelcome(n.content)),
  )

const announce = () => {
  channel?.postMessage('changed')
}

function pause(problem: string, action = 'Resume') {
  clearTimeout(timer)
  timer = undefined
  saidFailed = false
  set({ status: 'paused' })
  toast(problem, {
    tone: 'warn',
    durationMs: 0,
    action: { label: action, run: () => void resumeFromToast() },
    key: PAUSED,
  })
}

/** The toast's Resume: the toast is gone by then, so a refusal is said in a new one. */
async function resumeFromToast(): Promise<void> {
  if ((await resumeFolderBackup()) !== 'refused') return
  toast(CANT_WRITE, {
    tone: 'warn',
    durationMs: 0,
    action: { label: 'Choose folder', run: () => void chooseBackupFolder() },
    key: PAUSED,
  })
}

async function writeNow(now: number): Promise<SaveResult> {
  const target = folder
  if (!target || folderBackupStore.getState().status !== 'on') return 'cantWrite'
  if (!hasSomethingToSave()) return 'nothing'
  dirty = false
  try {
    const { text: plain, oldestLeftOut } = await buildBackupFile(now)
    const key = await getBackupKey()
    const text = key ? await encryptBackup(plain, key) : plain
    await writeFile(target, latestFile(), text)
    await writeFile(target, dailyFile(now), text)
    await pruneDailyCopies(target)
    // Another window changed the backup password during this save: save again with the new one.
    const after = await getBackupKey()
    if ((after?.salt ?? null) !== (key?.salt ?? null)) schedule()
    await forgetLockedText(target, after, [latestFile(), dailyFile(now)])
    await encryptLeftovers(target, after)
    await markBackedUp(now)
    set({ savedAt: now, oldestLeftOut })
    saidFailed = false
    return 'saved'
  } catch (e) {
    dirty = true
    const name = e instanceof DOMException ? e.name : ''
    console.error('Blankleaf: automatic backup failed', e)
    if (name === 'NotFoundError') {
      // The remembered folder is gone: the next step has to be picking a new one.
      folder = null
      await memory?.save(null)
      pause('Your backup folder was moved or deleted. Choose it again.', 'Choose folder')
      return 'cantWrite'
    }
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      pause('Automatic backup needs your permission again.')
      return 'cantWrite'
    }
    // Tried again every half minute: said once, not each time.
    if (!saidFailed) toast('Automatic backup couldn’t save. It will try again.', { tone: 'warn' })
    saidFailed = true
    schedule()
    return 'failed'
  }
}

/** Save now, or once more after the save already running. Says how it went. */
export function backupToFolderNow(now: number = Date.now()): Promise<SaveResult> {
  clearTimeout(timer)
  timer = undefined
  const saving = (writing ?? Promise.resolve()).then(() => writeNow(now))
  writing = saving.then(() => {})
  return saving
}

/**
 * Save once the delay has passed since the first change, at a pause in typing: each change puts
 * the save off until typing has paused, but never past the longest wait.
 */
function schedule() {
  dirty = true
  if (folderBackupStore.getState().status !== 'on') return
  const now = Date.now()
  if (timer === undefined) since = now
  clearTimeout(timer)
  // (Never a longer pause than the delay itself.)
  const typing = Math.min(SAVE_PAUSE_MS, delay)
  const at = Math.min(Math.max(since + delay, now + typing), since + delay * LONGEST_WAIT)
  timer = setTimeout(() => {
    timer = undefined
    void backupToFolderNow()
  }, at - now)
}

/**
 * The folder's files this browser looks after: its own, and the old ones every browser shared.
 * Never another browser's, nor backups exported into the folder by hand.
 */
const ownFile = (name: string) =>
  name === latestFile() ||
  name === previousFile() ||
  isDailyFile(name) ||
  name === OLD_LATEST_FILE ||
  name === OLD_PREVIOUS_FILE ||
  OLD_DAILY_FILE.test(name)

/**
 * Rewrite this app's backups in the folder for the backup key `to` (unencrypted for null):
 * files encrypted with `from` are opened with it, readable ones are encrypted. A file neither
 * key opens (an older password) is left as it is. Returns how many files couldn't be rewritten.
 */
async function recryptFiles(
  target: BackupFolder,
  from: BackupKey | null,
  to: BackupKey | null,
): Promise<number> {
  let failed = 0
  const names: string[] = []
  for await (const name of target.keys()) if (ownFile(name)) names.push(name)
  for (const name of names) {
    try {
      const now = await (
        await (await target.getFileHandle(name, { create: false })).getFile()
      ).text()
      let plain: string | null = null
      if (isEncryptedBackup(now)) {
        if (to && backupSalt(now) === to.salt) continue // already right
        plain = from ? await decryptBackup(now, from).catch(() => null) : null
      } else if (looksLikeBackup(now)) {
        if (!to) continue // already right
        plain = now
      }
      if (plain === null) continue
      await writeFile(target, name, to ? await encryptBackup(plain, to) : plain)
    } catch (e) {
      console.error(`Blankleaf: could not re-encrypt ${name}`, e)
      failed++
    }
  }
  return failed
}

/** The key the folder's files were last checked against (once per key, not on every save). */
let checkedFor: string | null | undefined

/** After a save: any readable backup left in the folder (older copies) gets encrypted too. */
async function encryptLeftovers(target: BackupFolder, key: BackupKey | null): Promise<void> {
  const salt = key?.salt ?? null
  if (!key || checkedFor === salt) return
  if ((await recryptFiles(target, null, key)) === 0) checkedFor = salt
}

/** The backup's text without readable copies of these locked notes, or null if it has none. */
function withoutLockedText(text: string, locked: Map<string, Note>): string | null {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text) as Record<string, unknown>
  } catch {
    return null
  }
  if (!data || !Array.isArray(data.notes)) return null
  let changed = false
  // Readable here: the note as it is now takes its place, locked, so restoring still brings it.
  const notes = (data.notes as (Partial<Note> | null)[]).map((n) => {
    const now = typeof n?.id === 'string' ? locked.get(n.id) : undefined
    if (!now || (n?.locked && !n.content)) return n
    changed = true
    return now
  })
  const out: Record<string, unknown> = { ...data, notes }
  if (Array.isArray(data.versions)) {
    const all = data.versions as (Partial<BackupVersion> | null)[]
    const versions = all.filter((v) => !(typeof v?.noteId === 'string' && locked.has(v.noteId)))
    if (versions.length < all.length) changed = true
    if (versions.length) out.versions = versions
    else delete out.versions
  }
  return changed ? JSON.stringify(out, null, 2) : null
}

/** The locked notes the folder's older backups were last cleaned of (once per change). */
let cleanedFor: string | undefined

/**
 * Older backups in the folder (other days' copies, the previous backup) were made while a note
 * now locked was readable: they're rewritten with the note locked, without its earlier
 * versions. A file another backup password locked can't be opened, and is left as it is.
 */
async function forgetLockedText(
  target: BackupFolder,
  key: BackupKey | null,
  fresh: string[],
): Promise<void> {
  const locked = new Map(
    Object.values(getStore().getState().notes)
      .filter((n) => n.locked)
      .map((n): [string, Note] => [n.id, n]),
  )
  const ids = [...locked.keys()].sort().join(' ')
  if (ids === cleanedFor) return
  let failed = false
  const names: string[] = []
  if (locked.size)
    for await (const name of target.keys())
      if (ownFile(name) && !fresh.includes(name)) names.push(name)
  for (const name of names) {
    try {
      const now = await (
        await (await target.getFileHandle(name, { create: false })).getFile()
      ).text()
      let plain: string | null = null
      if (!isEncryptedBackup(now)) plain = looksLikeBackup(now) ? now : null
      else if (key && backupSalt(now) === key.salt)
        plain = await decryptBackup(now, key).catch(() => null)
      const cleaned = plain === null ? null : withoutLockedText(plain, locked)
      if (cleaned === null) continue
      await writeFile(target, name, key ? await encryptBackup(cleaned, key) : cleaned)
    } catch (e) {
      // Tried again with the next save.
      console.error(`Blankleaf: could not take a locked note’s text out of ${name}`, e)
      failed = true
    }
  }
  if (!failed) cleanedFor = ids
}

/** The backup password was set, changed or removed: redo the saved backups, after any save. */
function onKeyChange(from: BackupKey | null, to: BackupKey | null): Promise<void> {
  const target = folder
  if (!target) return Promise.resolve()
  const run = async () => {
    const failed = await recryptFiles(target, from, to).catch(() => 1)
    // Otherwise the next save tries the leftovers again (paused folder, a locked file…).
    checkedFor = failed ? undefined : (to?.salt ?? null)
    // Files the old password kept closed can be opened now: they're checked for locked notes.
    cleanedFor = undefined
    if (failed)
      toast(
        `${failed === 1 ? 'A backup' : `${failed} backups`} in “${target.name}” couldn’t be re-encrypted. Back up now to replace ${failed === 1 ? 'it' : 'them'}.`,
        { tone: 'warn', action: { label: 'Back up now', run: () => void backupToFolderNow() } },
      )
  }
  writing = (writing ?? Promise.resolve()).then(run)
  return writing
}

/** Load the remembered folder and keep it up to date. Returns a function that stops watching. */
export async function startFolderBackup(
  store: StoreApi<AppStore>,
  db: BlankleafDB,
  mem: FolderMemory = dbMemory(db),
  saveDelay: number = SAVE_DELAY_MS,
): Promise<() => void> {
  delay = saveDelay
  memory = mem
  folder = null
  checkedFor = undefined
  cleanedFor = undefined
  dirty = false
  writing = null
  saidFailed = false
  set({
    savedAt: getLastBackupAt(),
    oldestLeftOut: 0,
    folderName: null,
    status: picker() ? 'off' : 'unsupported',
  })
  const stopWatching = store.subscribe((s, prev) => {
    if (s.notes !== prev.notes) schedule()
  })
  const onHide = () => {
    if (document.visibilityState === 'hidden' && dirty) void backupToFolderNow()
  }
  document.addEventListener('visibilitychange', onHide)
  const stopRecrypt = onBackupKeyChange(onKeyChange)
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(FOLDER_CHANNEL)
  if (channel) channel.onmessage = () => void followRememberedFolder()
  const stop = () => {
    stopRecrypt()
    channel?.close()
    channel = null
    stopWatching()
    document.removeEventListener('visibilitychange', onHide)
    clearTimeout(timer)
    timer = undefined
  }
  if (!picker()) return stop

  install = await installId(db)
  await followRememberedFolder()
  return stop
}

/**
 * This browser's id in the folder's file names: made once and kept with its notes, so all its
 * windows save to the same files, and another browser (or this one after its data is cleared)
 * to files of its own.
 */
async function installId(db: BlankleafDB): Promise<string> {
  const made = crypto.randomUUID().slice(0, 8)
  try {
    // In one go, so two windows opening at once agree on one.
    return await db.transaction('rw', db.kv, async () => {
      const saved = (await db.kv.get('backupInstall'))?.value
      if (typeof saved === 'string' && INSTALL_ID.test(saved)) return saved
      await db.kv.put({ key: 'backupInstall', value: made })
      return made
    })
  } catch (e) {
    // Then it lasts until the tab closes.
    console.error('Blankleaf: could not keep this browser’s backup id', e)
    return made
  }
}

/** Follow the folder saved for this browser (at startup, or after another window changed it). */
async function followRememberedFolder(): Promise<void> {
  const saved = await memory?.load().catch(() => null)
  if (!saved) {
    clearTimeout(timer)
    timer = undefined
    folder = null
    set({ status: picker() ? 'off' : 'unsupported', folderName: null })
    return
  }
  folder = saved
  cleanedFor = undefined
  set({ folderName: saved.name })
  if ((await saved.queryPermission({ mode: 'readwrite' }).catch(() => 'denied')) === 'granted') {
    set({ status: 'on' })
    schedule()
  } else pause('Automatic backup is paused until you allow it again.')
}

/** A file in the folder as text, or null if it isn't there (or can't be read). */
async function readText(target: BackupFolder, name: string): Promise<string | null> {
  try {
    return await (await (await target.getFileHandle(name, { create: false })).getFile()).text()
  } catch {
    return null
  }
}

/** The newest backup in the folder, whichever browser saved it (by when its file last changed). */
async function newestBackup(target: BackupFolder): Promise<{ name: string; text: string } | null> {
  try {
    const names: string[] = []
    for await (const name of target.keys()) if (ANY_LATEST_FILE.test(name)) names.push(name)
    let newest: File | null = null
    for (const name of names) {
      const file = await target
        .getFileHandle(name, { create: false })
        .then((f) => f.getFile())
        .catch(() => null)
      if (file && (!newest || file.lastModified > newest.lastModified)) newest = file
    }
    return newest && { name: newest.name, text: await newest.text() }
  } catch {
    return null
  }
}

export async function chooseBackupFolder(): Promise<void> {
  const pick = picker()
  if (!pick) return
  let chosen: BackupFolder
  try {
    chosen = await pick.call(window, { mode: 'readwrite', id: 'blankleaf-backup' })
  } catch (e) {
    if (isDomError(e, 'AbortError')) return // the picker was closed
    throw e
  }
  // Asked after the folder is picked: the browser shows its picker only straight after a click.
  if (!(await getBackupKey()) && (await backupPasswordStore.getState().ask('folder')) === 'cancel')
    return
  // Read first, so later automatic saves can't replace them before the user decides: this
  // browser's own backup there (the only one its saves replace), and the newest of any browser.
  const kept = await readText(chosen, latestFile())
  const newest = await newestBackup(chosen)
  folder = chosen
  // A new folder may hold readable backups from before, locked notes' text among them.
  checkedFor = undefined
  cleanedFor = undefined
  await memory?.save(chosen)
  announce()
  set({ status: 'on', folderName: chosen.name })
  if (kept !== null) {
    const key = await getBackupKey()
    const readable = key && !isEncryptedBackup(kept) && looksLikeBackup(kept)
    await writeFile(chosen, previousFile(), readable ? await encryptBackup(kept, key) : kept)
  }
  if (newest && !hasSomethingToSave()) {
    // Most likely a new browser or cleared data: offer the backup instead of replacing it.
    const copy = new File([newest.text], newest.name, { type: 'application/json' })
    toast('This folder already has a backup. Restore your notes from it?', {
      durationMs: 0,
      action: { label: 'Restore', run: () => void importFileList([copy]) },
    })
    return
  }
  await backupToFolderNow()
  toast(`Automatic backup is on. Saving to “${chosen.name}”.`)
}

/** False once the remembered folder has been lost and a new one must be picked. */
export const hasBackupFolder = () => folder !== null

/** Must run from a click: browsers only show the permission prompt after one. */
export async function resumeFolderBackup(): Promise<SaveResult | null> {
  // Choosing the folder again says how that went itself.
  if (!folder) return chooseBackupFolder().then(() => null)
  const asked = await folder.requestPermission({ mode: 'readwrite' }).catch(() => 'denied')
  if (asked !== 'granted') return 'refused'
  set({ status: 'on' })
  return backupToFolderNow()
}

export async function turnOffFolderBackup(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  folder = null
  await memory?.save(null)
  announce()
  set({ status: 'off', folderName: null })
}

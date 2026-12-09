import { OPENABLE_EXTENSIONS } from '../../domain/languages'
/** User-facing backup actions: export all, export one note, import files. */
import { deleteVersions, importVersions, keepVersion } from '../../db/versionsRepo'
import { mergeSettings } from '../../domain/defaults'
import type { Note } from '../../domain/types'
import { lastEdited } from '../../domain/edited'
import { scrubJournals } from '../../store/journal'
import { forgetState } from '../editor/historyCache'
import { getShareHost } from '../share/shareStore'
import { getActiveDb } from '../../store/dataReset'
import { getStore } from '../../store/store'
import { toast } from '../../ui/toast'
import {
  BACKUP_IMPORT_MAX_BYTES,
  BackupError,
  backupFileName,
  backupText,
  looksLikeBackup,
  oldestVersions,
  parseBackup,
  planImport,
  type BackupVersion,
  type ImportPlan,
} from './backup'
import { backupSalt, decryptBackup, encryptBackup, isEncryptedBackup } from './backupCrypto'
import { getBackupKey } from './backupKey'
import { backupPasswordStore } from './backupPasswordStore'
import { decodeText } from './decodeText'
import { downloadText } from './download'
import { fileToNote, isProbablyBinary, noteExportFile } from './importFiles'
import { importStore, type ImportView } from './importStore'
import { markBackedUp } from './meta'
import { saveTextFile } from './saveFile'
import { rememberWords } from '../spell/personalDictionary'

const MAX_FILE_BYTES = 50 * 1024 * 1024

/**
 * The text of a full backup, and whether it managed to include all the version history: else
 * how many of the oldest versions it left out to stay small enough to import (0 when it holds
 * none at all).
 */
export async function buildBackupFile(now: number): Promise<{
  text: string
  noteCount: number
  trashCount: number
  hasHistory: boolean
  oldestLeftOut: number
}> {
  const s = getStore().getState()
  const notes = Object.values(s.notes)
  const { versions, complete } = await versionsForBackup(
    notes.filter((n) => !n.locked).map((n) => n.id),
  )
  const { text, withVersions, leftOut } = backupText(notes, s.settings, now, versions)
  const trashCount = notes.filter((n) => n.deletedAt !== null).length
  return {
    text,
    // The notes in Trash are in the file too, but counted on their own.
    noteCount: notes.length - trashCount,
    trashCount,
    hasHistory: complete && !leftOut,
    oldestLeftOut: withVersions ? leftOut : 0,
  }
}

/** A backup file, ready to hand over, and what to do once it has been. */
interface ReadyBackup {
  name: string
  text: string
  /** Remember the backup and say what it held ("saved", "sent"). */
  done(): Promise<void>
}

/**
 * Build a backup of everything, encrypted with the backup password. Without one yet, it asks
 * first (set one, or go on without); null when that's cancelled.
 */
async function readyBackup(
  now: number,
  how: 'ask' | 'plain',
  verb: 'saved' | 'sent',
): Promise<ReadyBackup | null> {
  const key = await getBackupKey()
  if (!key && how === 'ask') {
    const answer = await backupPasswordStore.getState().ask('export')
    if (answer === 'set') return readyBackup(now, how, verb)
    if (answer === 'plain') return readyBackup(now, 'plain', verb)
    return null
  }
  const { text, noteCount, trashCount, hasHistory, oldestLeftOut } = await buildBackupFile(now)
  const out = key ? await encryptBackup(text, key) : text
  return {
    name: backupFileName(now),
    text: out,
    async done() {
      await markBackedUp(now)
      const what = `${key ? 'Encrypted backup' : 'Backup'} ${verb}`
      const count = `${noteCount} ${noteCount === 1 ? 'note' : 'notes'}${
        trashCount ? `, plus ${trashCount} in Trash` : ''
      }`
      if (hasHistory) toast(`${what} (${count}). Keep it somewhere safe.`)
      else if (oldestLeftOut)
        toast(
          `${what} (${count}), without ${oldestVersions(oldestLeftOut)}, so it stays small enough to import.`,
          { tone: 'warn' },
        )
      else toast(`${what} (${count}), without version history.`, { tone: 'warn' })
    },
  }
}

/** Download a backup of everything (see readyBackup). */
export async function exportAll(
  now: number = Date.now(),
  how: 'ask' | 'plain' = 'ask',
): Promise<void> {
  const backup = await readyBackup(now, how, 'saved')
  if (!backup) return
  downloadText(backup.name, 'application/json', backup.text)
  await backup.done()
}

const BACKUP_MIME = 'application/json'

/** Whether this browser can hand a file to the device's share sheet (AirDrop, Mail, Files…). */
export function canSendFiles(): boolean {
  try {
    const probe = new File([''], 'blankleaf-backup.json', { type: BACKUP_MIME })
    return navigator.canShare?.({ files: [probe] }) ?? false
  } catch {
    return false
  }
}

const isDomError = (e: unknown, name: string) => e instanceof DOMException && e.name === name

/**
 * Hand a backup of everything to the share sheet, to move it to another device. Browsers only
 * open it soon after a click, and building the file can take longer than that (Safari is
 * strict), so when it's refused a toast offers Send, whose click opens it with the file ready.
 */
export async function sendBackup(now: number = Date.now()): Promise<void> {
  const backup = await readyBackup(now, 'ask', 'sent')
  if (backup) await share(backup, new File([backup.text], backup.name, { type: BACKUP_MIME }))
}

async function share(backup: ReadyBackup, file: File): Promise<void> {
  try {
    await navigator.share({ files: [file], title: 'Blankleaf backup' })
  } catch (e) {
    if (isDomError(e, 'AbortError')) return // closed the share sheet: nothing was sent
    if (isDomError(e, 'NotAllowedError')) {
      toast('Your backup is ready to send.', {
        key: 'send-backup',
        action: { label: 'Send', run: () => void share(backup, file) },
      })
      return
    }
    console.error('Blankleaf: couldn’t share the backup', e)
    toast('Couldn’t send the backup. Use Back up… to save it as a file instead.', {
      tone: 'warn',
    })
    return
  }
  await backup.done()
}

/** Every saved version of these notes. A problem reading them never blocks the backup. */
async function versionsForBackup(
  noteIds: string[],
): Promise<{ versions: BackupVersion[]; complete: boolean }> {
  const db = getActiveDb()
  if (!db) return { versions: [], complete: true }
  try {
    const ids = new Set(noteIds)
    const rows = await db.versions.toArray()
    const versions = rows
      .filter((v) => ids.has(v.noteId))
      .map(({ noteId, at, content }) => ({ noteId, at, content }))
    return { versions, complete: true }
  } catch (e) {
    console.error('Blankleaf: could not read version history for the backup', e)
    return { versions: [], complete: false }
  }
}

export function exportNote(id: string): void {
  const note = getStore().getState().notes[id]
  if (!note) return
  const f = noteExportFile(note)
  downloadText(f.name, f.mime, f.text)
}

/** Cmd/Ctrl+S: save the note as a file, asking where to put it when the browser can. */
export async function saveNoteAsFile(id: string): Promise<void> {
  const note = getStore().getState().notes[id]
  if (!note || note.locked) return
  const f = noteExportFile(note)
  const saved = await saveTextFile(f.name, f.mime, f.text)
  // A download shows in the browser's own downloads list; a saved file needs a word from us.
  if (saved.outcome === 'saved') toast(`Saved “${saved.name}”`)
}

async function tombstoneIdsFromDb(): Promise<Set<string>> {
  const db = getActiveDb()
  if (!db) return new Set()
  return new Set(await db.tombstones.toCollection().primaryKeys())
}

/** A file, or a handle to one (the files the app was opened with), read when its turn comes. */
type ImportFile = File | { name: string; getFile(): Promise<File> }

/**
 * Import picked or dropped files. A Blankleaf backup opens the merge dialog (several, one after
 * another); any other text file becomes a new note in the matching format; binary files are
 * refused. One that can't be read is skipped, and the others still open.
 */
export async function importFileList(
  files: readonly ImportFile[],
  opts: { tombstoneIds?: Set<string> } = {},
): Promise<void> {
  const s = getStore().getState()
  const opened: string[] = []
  // The files left out, by why: those left out for the same reason are named together.
  const skipped = new Map<string, string[]>()
  const skip = (name: string, why: string) => skipped.set(why, [...(skipped.get(why) ?? []), name])

  for (const source of files) {
    let file: File
    let text: string
    try {
      file = 'getFile' in source ? await source.getFile() : source
      // Backups can be larger than other files: their start says what they are.
      const limit = looksLikeBackup(await file.slice(0, 2000).text())
        ? BACKUP_IMPORT_MAX_BYTES
        : MAX_FILE_BYTES
      if (file.size > limit) {
        skip(file.name, `larger than ${limit / 1024 / 1024} MB`)
        continue
      }
      // Decoded first: UTF-16 text is full of NUL bytes, but not NUL characters.
      text = await decodeText(file)
    } catch (e) {
      // A folder dropped along with the files, or a file moved since it was chosen.
      console.error(`Blankleaf: could not read ${source.name}`, e)
      skip(source.name, 'couldn’t be read (a folder, or a file that was moved or deleted)')
      continue
    }
    if (isProbablyBinary(text)) {
      skip(file.name, 'not a text file')
      continue
    }
    // A backup is recognised by its content, so renamed or extension-less files still work.
    if (looksLikeBackup(text)) {
      await offerBackup(file.name, text, opts.tombstoneIds)
      continue
    }
    const note = fileToNote(file.name, text, Date.now(), s.settings)
    opened.push(getStore().getState().newNote(note))
  }

  // One message for all the files left out, each with why.
  const left = [...skipped].map(([why, names]) => `${names.join(', ')} — ${why}`)
  if (left.length) toast(`Skipped ${left.join('; ')}.`, { tone: 'warn' })
  if (opened.length > 1) toast(`Opened ${opened.length} files as notes.`)
}

/** Offer a backup in the import dialog, after any offered before it (see importStore). */
async function offerBackup(fileName: string, text: string, tombstoneIds?: Set<string>) {
  let plain: string | null = text
  if (isEncryptedBackup(text)) {
    // This device's own backups open by themselves; others ask for the password.
    const key = await getBackupKey()
    plain =
      key && backupSalt(text) === key.salt ? await decryptBackup(text, key).catch(() => null) : null
  }
  if (plain !== null) importStore.getState().offer(fileName, await readBackup(plain, tombstoneIds))
  else
    importStore.getState().offer(fileName, () => {
      // Kept for when its password opens it.
      pendingTombstones = tombstoneIds
      return { encrypted: text }
    })
}

/**
 * Read a backup's text: what importing it would change, worked out when it's asked for (so
 * against the notes here then), or why it can't be read.
 */
async function readBackup(text: string, tombstoneIds?: Set<string>): Promise<() => ImportView> {
  try {
    const backup = parseBackup(text)
    const tombs = tombstoneIds ?? (await tombstoneIdsFromDb())
    return () => ({ plan: planImport(getStore().getState().notes, tombs, backup) })
  } catch (e) {
    const error = e instanceof BackupError ? e.message : 'This file could not be read.'
    return () => ({ error })
  }
}

/**
 * Open the encrypted backup waiting in the import dialog. Returns false for a wrong password
 * (the dialog stays open to try again).
 */
export async function unlockImport(password: string): Promise<boolean> {
  const { encrypted, fileName } = importStore.getState()
  if (!encrypted) return false
  let view: ImportView
  try {
    view = (await readBackup(await decryptBackup(encrypted, password), pendingTombstones))()
  } catch (e) {
    if (!(e instanceof BackupError)) return false
    view = { error: e.message }
  }
  // Closed (or on to the next backup) while the password was being checked: leave it be.
  const now = importStore.getState()
  if (now.open && now.encrypted === encrypted) now.show({ fileName, ...view })
  return true
}

/** Tombstones handed to importFileList, kept for the backup shown waiting for its password. */
let pendingTombstones: Set<string> | undefined

export interface ImportResult {
  /** Notes that came in. */
  count: number
  /** Locked copies left out because the note is a live pad here (see applyImport). */
  livePadsKept: number
}

/**
 * Apply a confirmed import plan to the store; persistence writes it to IndexedDB. The backup's
 * settings replace the ones here only with `restoreSettings`.
 */
export async function applyImport(
  plan: ImportPlan,
  restoreDeleted: boolean,
  restoreSettings = false,
): Promise<ImportResult> {
  const planned = [...plan.add, ...plan.update, ...(restoreDeleted ? plan.deletedRestorable : [])]
  // The dialog may have stayed open while notes were edited: never replace newer text.
  const now = getStore().getState().notes
  const newer = planned.filter((n) => !now[n.id] || n.updatedAt > now[n.id].updatedAt)
  // Others edit a live pad note, so it can't be locked (locking here asks to stop the pad first):
  // a locked copy of one is left out, or its empty text would empty the pad for everyone.
  const livePadLocked = (n: Note) => !!n.locked && now[n.id]?.pad?.state === 'live'
  const incoming = newer.filter((n) => !livePadLocked(n))
  const livePadsKept = newer.length - incoming.length
  // Notes this import locks: like locking one here, every readable copy kept of it must go.
  const newlyLocked = incoming.filter((n) => n.locked && now[n.id] && !now[n.id].locked)
  getStore().getState().importNotes(incoming)
  // Words added to the spelling dictionary come too: added to the ones here, none taken away.
  const learned = rememberWords(plan.dictionary)
  if (learned.length) void import('../spell/spellService').then((m) => m.teachWords(learned))
  // Checked on the way in: one out of range (a damaged file) could make the app unreadable.
  if (restoreSettings) getStore().getState().updateSettings(mergeSettings(plan.settings))
  // Text this import replaced, kept as a version below (as a restore keeps it). Never when the
  // copy coming in is locked: then every readable copy must go.
  const imported = getStore().getState().notes
  const replaced = incoming.flatMap((n) => {
    const here = now[n.id]
    return here && !here.locked && !n.locked && imported[n.id].content !== here.content
      ? [here]
      : []
  })
  for (const n of newlyLocked) {
    forgetState(n.id)
    scrubJournals(n.id)
  }
  // Their links stop too, and the copies stored for them go (as locking here does).
  const host = getShareHost()
  if (host && newlyLocked.length) {
    // Read from storage first: a host whose code is still loading knows of no shares yet.
    await host.refresh().catch((e: unknown) => console.error('Blankleaf: couldn’t read shares', e))
    const ids = new Set(newlyLocked.map((n) => n.id))
    await Promise.all(
      host
        .active()
        .filter((s) => ids.has(s.noteId))
        .map((s) => host.stop(s.id)),
    )
  }
  if (restoreDeleted && plan.deletedRestorable.length) {
    await getActiveDb()?.tombstones.bulkDelete(plan.deletedRestorable.map((n) => n.id))
  }
  const db = getActiveDb()
  if (db && newlyLocked.length)
    await deleteVersions(
      db,
      newlyLocked.map((n) => n.id),
    )
  if (db && plan.versions) {
    // Versions of a permanently deleted note come back only if the note itself does.
    const skipped = new Set(restoreDeleted ? [] : plan.deletedRestorable.map((n) => n.id))
    // A locked note's earlier versions were deleted on purpose: plain text must not return.
    const notes = getStore().getState().notes
    await importVersions(
      db,
      plan.versions.filter((v) => !skipped.has(v.noteId) && !notes[v.noteId]?.locked),
    )
  }
  // Dated by when it was written, among the backup's own versions.
  if (db) for (const n of replaced) await keepVersion(db, n.id, n.content, lastEdited(n))
  return { count: incoming.length, livePadsKept }
}

/** Open the OS file picker for import. */
export function pickFilesToImport(): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = [...OPENABLE_EXTENSIONS, 'text/*', 'application/json'].join(',')
  input.onchange = () => void importFileList([...(input.files ?? [])])
  input.click()
}

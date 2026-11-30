import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { openDb, type BlankleafDB } from '../../db/db'
import { listVersions, saveVersion, VERSIONS_KEPT } from '../../db/versionsRepo'
import { DEFAULT_SETTINGS, newNoteDraft } from '../../domain/defaults'
import { registerStorage } from '../../store/dataReset'
import { startPersistence } from '../../store/persistence'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { toB64url } from '../share/b64'
import { deriveSecrets } from '../share/crypto'
import { createShareHost } from '../share/host'
import { parseShareHash } from '../share/link'
import { createMemoryTransport } from '../share/memoryTransport'
import { isReply, type Reply } from '../share/protocol'
import { setShareHost } from '../share/shareStore'
import type { ShareTransport } from '../share/transport'
import { applyImport, exportAll } from './actions'
import * as backup from './backup'
import { backupText, buildBackup, parseBackup, planImport, type BackupVersion } from './backup'
import * as download from './download'
import { rememberWords } from '../spell/personalDictionary'

let db: BlankleafDB
beforeEach(() => {
  db = openDb(`backup-versions-${Math.random()}`)
  registerStorage(db, null)
})
afterEach(async () => {
  vi.restoreAllMocks()
  registerStorage(null, null)
  db.close()
  await db.delete()
})

const note = (id: string) => ({ ...newNoteDraft(1, DEFAULT_SETTINGS, id), content: 'now' })
const v = (noteId: string, at: number, content = `v${at}`) => ({ noteId, at, content })

/** Backups too big to import with more than the version saved at `at`, as if it were huge. */
function roomForNewest(at: number) {
  const real = backup.backupText
  vi.spyOn(backup, 'backupText').mockImplementation((notes, settings, now, versions) => {
    const newest = versions.filter((x) => x.at === at)
    const room = new Blob([real(notes, settings, now, newest, Infinity).text]).size
    return real(notes, settings, now, versions, room)
  })
}

describe('version history in backups', () => {
  it('a full backup includes every note’s versions', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'now' })
    await saveVersion(db, id, 'earlier', 100)
    const save = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
    await exportAll(1000, 'plain')
    const backup = parseBackup(save.mock.calls[0][2])
    expect(backup.versions).toEqual([{ noteId: id, at: 100, content: 'earlier' }])
  })

  it('stays readable by older versions of the app', () => {
    const b = buildBackup([note('a')], DEFAULT_SETTINGS, 1, [v('a', 5)])
    expect(b.schemaVersion).toBe(1)
    expect(buildBackup([note('a')], DEFAULT_SETTINGS, 1)).not.toHaveProperty('versions')
  })

  it('reads old backups that have no versions', () => {
    const text = JSON.stringify(buildBackup([note('a')], DEFAULT_SETTINGS, 1))
    expect(parseBackup(text).versions).toBeUndefined()
  })

  it('ignores damaged entries, unknown notes and more versions than are kept', () => {
    const many = Array.from({ length: VERSIONS_KEPT + 3 }, (_, i) => v('a', i))
    const text = JSON.stringify({
      ...buildBackup([note('a')], DEFAULT_SETTINGS, 1),
      versions: [...many, v('ghost', 1), { noteId: 'a', at: 'x', content: 'y' }, 7, null],
    })
    const got = parseBackup(text).versions!
    expect(got).toHaveLength(VERSIONS_KEPT)
    expect(got.every((x) => x.noteId === 'a')).toBe(true)
    expect(Math.min(...got.map((x) => x.at))).toBe(3) // the newest are kept
  })

  it('importing restores versions and doesn’t duplicate ones already here', async () => {
    initStore(createAppStore())
    await saveVersion(db, 'a', 'v5', 5)
    const backup = parseBackup(
      JSON.stringify(buildBackup([note('a')], DEFAULT_SETTINGS, 1, [v('a', 5), v('a', 9)])),
    )
    await applyImport(planImport({}, new Set(), backup), false)
    expect((await listVersions(db, 'a')).map((x) => x.at)).toEqual([9, 5])
  })

  it('doesn’t restore versions of a deleted note that isn’t being restored', async () => {
    initStore(createAppStore())
    const backup = parseBackup(
      JSON.stringify(buildBackup([note('a')], DEFAULT_SETTINGS, 1, [v('a', 5)])),
    )
    await applyImport(planImport({}, new Set(['a']), backup), false)
    expect(await listVersions(db, 'a')).toEqual([])
  })

  it('leaves versions out rather than make a backup too big to import', () => {
    const big = backupText([note('a')], DEFAULT_SETTINGS, 1, [v('a', 5, 'x'.repeat(500))], 300)
    expect(big.withVersions).toBe(false)
    expect(parseBackup(big.text).versions).toBeUndefined()
    const small = backupText([note('a')], DEFAULT_SETTINGS, 1, [v('a', 5)], 100_000)
    expect(small.withVersions).toBe(true)
  })

  it('keeps version history in a backup well over 45 MB: importing takes up to 500 MB', () => {
    const draft = (at: number) => v('a', at, `${at} `.padEnd(1024 * 1024, 'x'))
    const versions = Array.from({ length: 46 }, (_, i) => draft(i + 1))
    expect(backupText([note('a')], DEFAULT_SETTINGS, 1, versions).withVersions).toBe(true)
  })

  it('too big to import with every version, it leaves out the oldest first, and says how many', () => {
    const notes = [note('a'), note('b')]
    const words = (at: number) => `draft ${at} `.repeat(40)
    const versions = [
      v('a', 1, words(1)),
      v('b', 4, words(4)),
      v('a', 2, words(2)),
      v('b', 3, words(3)),
    ]
    const newest = [versions[1], versions[3]]
    // Room for the two newest, to the byte.
    const room = new Blob([backupText(notes, DEFAULT_SETTINGS, 1, newest, Infinity).text]).size
    const out = backupText(notes, DEFAULT_SETTINGS, 1, versions, room)
    expect(new Blob([out.text]).size).toBeLessThanOrEqual(room)
    expect(out).toMatchObject({ withVersions: true, leftOut: 2 })
    const kept = parseBackup(out.text).versions?.map((x) => x.at)
    expect(kept?.sort()).toEqual([3, 4])
  })

  it('is the backup itself as JSON, to the byte, with whatever versions fit', () => {
    // The spelling dictionary's words go last in the file.
    rememberWords(['Blankleaf', 'naïve'])
    onTestFinished(() => localStorage.removeItem('blankleaf:dictionary'))
    const notes = [{ ...note('a'), content: 'Ça va? 日本語 👋🏽' }, note('b')]
    const versions = [v('a', 1, 'été 👨‍👩‍👧'), v('b', 3, 'two\nlines "quoted"'), v('a', 2, 'Привет')]
    const json = (kept: BackupVersion[]) =>
      JSON.stringify(buildBackup(notes, DEFAULT_SETTINGS, 1, kept), null, 2)
    expect(backupText(notes, DEFAULT_SETTINGS, 1, versions).text).toBe(json(versions))
    expect(backupText(notes, DEFAULT_SETTINGS, 1, []).text).toBe(json([]))
    // Room for the two newest, to the byte (in UTF-8): one byte less, and only the newest fits.
    const room = new Blob([json(versions.slice(1))]).size
    expect(backupText(notes, DEFAULT_SETTINGS, 1, versions, room)).toEqual({
      text: json(versions.slice(1)),
      withVersions: true,
      leftOut: 1,
    })
    expect(backupText(notes, DEFAULT_SETTINGS, 1, versions, room - 1).leftOut).toBe(2)
  })

  // A big backup is made after each pause in typing: making it does nothing twice.
  it('makes each note and each version into text once', () => {
    const reads = new Map<string, number>()
    /** `item`, counting each time its text is read. */
    const watched = <T extends object>(item: T, name: string, content: string): T =>
      Object.defineProperty({ ...item }, 'content', {
        enumerable: true,
        get: () => (reads.set(name, (reads.get(name) ?? 0) + 1), content),
      })
    const notes = ['a', 'b'].map((id) => watched(note(id), id, `${id} now`))
    const versions = [1, 2, 3].map((at) => watched(v('a', at), `a${at}`, `draft ${at}`))
    const out = backupText(notes, DEFAULT_SETTINGS, 1, versions)
    expect(
      parseBackup(out.text)
        .versions?.map((x) => x.content)
        .sort(),
    ).toEqual(['draft 1', 'draft 2', 'draft 3'])
    expect(Object.fromEntries(reads)).toEqual({ a: 1, b: 1, a1: 1, a2: 1, a3: 1 })
  })

  it('Export says how many of the oldest versions it had to leave out', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'now' })
    for (const at of [100, 200, 300])
      await saveVersion(db, id, `draft ${at} `.repeat(40), at, { force: true })
    roomForNewest(300)
    const save = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
    await exportAll(1000, 'plain')
    expect(parseBackup(save.mock.calls[0][2]).versions?.map((x) => x.at)).toEqual([300])
    expect(toastStore.getState().toasts.at(-1)).toMatchObject({
      msg: 'Backup saved (1 note), without the 2 oldest versions, so it stays small enough to import.',
      tone: 'warn',
    })
  })

  it('still saves the backup if versions can’t be read', async () => {
    const store = initStore(createAppStore())
    store.getState().newNote({ content: 'now' })
    vi.spyOn(db.versions, 'toArray').mockRejectedValue(new Error('nope'))
    const save = vi.spyOn(download, 'downloadText').mockImplementation(() => {})
    await exportAll(1000, 'plain')
    expect(save).toHaveBeenCalledOnce()
    expect(toastStore.getState().toasts.at(-1)?.msg).toMatch(/without version history/)
  })
})

describe('applying an import later', () => {
  it('never replaces text typed after the import was planned', async () => {
    let t = 1000
    const store = initStore(createAppStore(undefined, () => ++t))
    const id = store.getState().newNote({ content: 'old' })
    const backupCopy = { ...store.getState().notes[id], content: 'from backup', updatedAt: 5000 }
    const plan = planImport(store.getState().notes, new Set(), {
      schemaVersion: 1,
      exportedAt: 5000,
      notes: [backupCopy],
      settings: DEFAULT_SETTINGS,
    } as never)
    expect(plan.update).toHaveLength(1)
    t = 9000
    store.getState().updateContent(id, 'typed while the dialog was open')
    await applyImport(plan, false)
    expect(store.getState().notes[id].content).toBe('typed while the dialog was open')
  })

  it('keeps the text it replaces as a version', async () => {
    const MIN = 60_000
    let t = 1000
    const store = initStore(createAppStore(undefined, () => t))
    const persistence = startPersistence(store, db, { now: () => t })
    registerStorage(db, persistence)
    try {
      const id = store.getState().newNote({ content: 'first words' })
      await persistence.flush()
      // Two minutes later: too soon for a version of its own.
      t += 2 * MIN
      store.getState().updateContent(id, 'typed here, never backed up')
      await persistence.flush()
      // A newer copy from another device, with that device's versions.
      const later = t + 10 * MIN
      const theirs = { ...store.getState().notes[id], content: 'from the backup', editedAt: later }
      const backup = parseBackup(
        JSON.stringify(
          buildBackup([{ ...theirs, updatedAt: later }], DEFAULT_SETTINGS, later, [
            v(id, later - MIN, 'their draft'),
            v(id, later, 'from the backup'),
          ]),
        ),
      )
      await applyImport(planImport(store.getState().notes, new Set(), backup), false)
      await persistence.flush()
      expect(store.getState().notes[id].content).toBe('from the backup')
      expect((await listVersions(db, id)).map((x) => x.content)).toContain(
        'typed here, never backed up',
      )
    } finally {
      persistence.stop()
    }
  })
})

describe('importing a locked copy of a note', () => {
  it('removes the readable versions this browser kept of it', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'secret plans' })
    await saveVersion(db, id, 'secret plans', 100)
    const lockedCopy = {
      ...store.getState().notes[id],
      content: '',
      updatedAt: Date.now() + 60_000,
      locked: { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id },
    }
    const plan = planImport(store.getState().notes, new Set(), {
      schemaVersion: 1,
      exportedAt: lockedCopy.updatedAt,
      notes: [lockedCopy],
      settings: DEFAULT_SETTINGS,
    } as never)
    await applyImport(plan, false)
    expect(store.getState().notes[id].locked).toBeTruthy()
    expect(await listVersions(db, id)).toEqual([])
  })

  it('stops its shares, and their stored copies go, as locking it here does', async () => {
    const store = initStore(createAppStore())
    const id = store.getState().newNote({ content: 'secret plans' })
    const t = createMemoryTransport()
    const host = createShareHost({
      db,
      transport: t,
      appUrl: 'https://x.dev/blankleaf/',
      channel: null,
      closeAfterReplyMs: 10,
    })
    setShareHost(host)
    try {
      const shared = await host.create(store.getState().notes[id], {
        expiresInMs: 300_000,
        password: null,
      })
      const lockedCopy = {
        ...store.getState().notes[id],
        content: '',
        updatedAt: Date.now() + 60_000,
        locked: { v: 1, salt: 's', iv: 'i', data: 'd', iterations: 1, origin: id },
      }
      const plan = planImport(store.getState().notes, new Set(), {
        schemaVersion: 1,
        exportedAt: lockedCopy.updatedAt,
        notes: [lockedCopy],
        settings: DEFAULT_SETTINGS,
      } as never)
      await applyImport(plan, false)
      expect(host.active()).toEqual([])
      expect(await db.shares.get(shared.id)).toBeUndefined()
      expect(await ask(t, shared.link)).toEqual({ type: 'stopped' })
    } finally {
      host.dispose()
      setShareHost(null)
    }
  })
})

/** What a share link answers someone opening it now (a link without a password). */
async function ask(t: ShareTransport, link: string): Promise<Reply> {
  const parts = parseShareHash(new URL(link).hash)!
  const s = await deriveSecrets(parts.key, parts.exp, null)
  const conn = await t.connect(s.peerId, 500)
  const reply = new Promise<Reply>((resolve) => conn.onMessage((m) => isReply(m) && resolve(m)))
  conn.send({ type: 'hello', v: 1, readToken: toB64url(s.readToken) })
  return reply
}

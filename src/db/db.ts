/**
 * IndexedDB schema (via Dexie).
 *
 * Migration rule: never drop or rewrite user data destructively. A new schema is a new
 * `this.version(n).stores({...}).upgrade(tx => ...)` that transforms rows in place.
 */
import Dexie, { type Table } from 'dexie'
import type { CloseMsg } from '../features/pad/crypto'
import type { Note, Session, Settings } from '../domain/types'

export interface Meta {
  schemaVersion: number
  lastBackupAt: number | null
  welcomeShown: boolean
}

export interface KvMap {
  session: Session
  settings: Partial<Settings>
  meta: Meta
  /** The folder chosen for automatic backups (a browser file handle). */
  backupFolder: unknown
  /** The backup password's key (not the password), so automatic backups stay encrypted. */
  backupKey: unknown
  /** This browser's id in the names of its files in the backup folder. */
  backupInstall: string
  /** The name this browser shows in live pads (see features/pad). */
  padName: string
}

export type KvKey = keyof KvMap

export interface KvRow {
  key: KvKey
  value: unknown
}

export interface Tombstone {
  id: string
  purgedAt: number
}

/** An active link share served by this browser (see features/share). */
export interface ShareRow {
  id: string
  noteId: string
  title: string
  /** Link key, base64url. Deleted with the row when the share ends. */
  keyB64: string
  /** Expiry in epoch seconds, as carried in the link. */
  exp: number
  peerId: string
  readTokenHash: string
  /** Kept on this device only so "Copy message" works after a restart. */
  password: string | null
  /** AES-GCM IV and ciphertext, base64url (strings survive every structured-clone realm). */
  iv: string
  ciphertext: string
  createdAt: number
  expiresAt: number
  opens: number
  lastOpenedAt: number | null
  failures: number
  coolDownUntil: number
  coolDownMs: number
  stopped: boolean
}

/** A saved earlier state of a note (version history). */
export interface VersionRow {
  id?: number
  noteId: string
  at: number
  content: string
}

/** A live pad this browser has joined or opened (see features/pad). */
export interface PadRow {
  /** The padId, derived from the link key. */
  id: string
  noteId: string
  role: 'owner' | 'guest'
  state: 'live' | 'closed' | 'left'
  /** The link key, so the link can be shown again. */
  key: Uint8Array
  /** Expiry in epoch seconds, as carried in the link; 0 means never. */
  exp: number
  hasPassword: boolean
  ownerPub: Uint8Array
  /** Derived keys, so a rejoin needs no password. Non-extractable; stored by structured clone. */
  roomKey: CryptoKey
  proofKey: CryptoKey
  /** The owner's signing key; only on the owner's browser. */
  ownerKey?: CryptoKey
  /** The owner's signed close, kept so this browser can keep answering with it. */
  close?: CloseMsg
  closedAt?: number
  /** Encoded Yjs state. */
  ydoc: Uint8Array
  /** This browser's name in the pad. */
  name: string
  updatedAt: number
}

/** Kept from the app's former name (Notepadz): renaming it would orphan everyone's saved notes. */
export const DB_NAME = 'notepadz'
export const SCHEMA_VERSION = 4

export class BlankleafDB extends Dexie {
  notes!: Table<Note, string>
  kv!: Table<KvRow, KvKey>
  tombstones!: Table<Tombstone, string>
  shares!: Table<ShareRow, string>
  versions!: Table<VersionRow, number>
  pads!: Table<PadRow, string>

  constructor(name: string) {
    super(name)
    this.version(1).stores({
      notes: '&id, updatedAt, deletedAt, pinned',
      kv: '&key',
      tombstones: '&id',
    })
    // v2 only adds the shares table; existing data is untouched.
    this.version(2).stores({ shares: '&id, expiresAt, noteId' })
    // v3 only adds version history; existing data is untouched.
    this.version(3).stores({ versions: '++id, noteId, [noteId+at]' })
    // v4 only adds live pads; existing data is untouched.
    this.version(4).stores({ pads: '&id, noteId, state' })
  }
}

export function openDb(name: string = DB_NAME): BlankleafDB {
  return new BlankleafDB(name)
}

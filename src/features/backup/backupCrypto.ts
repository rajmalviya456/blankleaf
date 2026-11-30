/**
 * Encrypted backup files: the whole backup is compressed, then encrypted with AES-256-GCM using
 * a key derived from the backup password by PBKDF2-SHA-256 (as locked notes are). The file says
 * only that it's an encrypted Blankleaf backup; notes, titles and settings are all inside.
 */
import {
  deriveKey,
  fromB64,
  passwordIterations,
  toB64,
  toB64Long,
  WrongPasswordError,
} from '../lock/lockCrypto'
import { BACKUP_IMPORT_MAX_BYTES, BackupError } from './backup'

/** A backup password's key. This device keeps it so automatic backups stay encrypted. */
export interface BackupKey {
  key: CryptoKey
  salt: string
  iterations: number
}

interface EncryptedFile {
  app: 'blankleaf'
  encrypted: { v: 1; salt: string; iterations: number; iv: string; gzip: boolean; data: string }
}

const AAD = new TextEncoder().encode('blankleaf-backup-v1')
/** More rounds than this (3× the default) would stall the tab: only a changed file asks for it. */
const MAX_ITERATIONS = 2_000_000

export async function newBackupKey(password: string): Promise<BackupKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iterations = passwordIterations()
  return { key: await deriveKey(password, salt, iterations), salt: toB64(salt), iterations }
}

const canZip = () => typeof CompressionStream !== 'undefined'

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Response(bytes as BodyInit).body!.pipeThrough(stream)
  return new Uint8Array(await new Response(out).arrayBuffer())
}

/** Bytes fed in at a time, so unpacking stops soon after the limit (any one step grows ≤ 1000×). */
const STEP = 16 * 1024

/** `bytes` gunzipped, or null past `max` bytes: unpacking stops there. */
async function gunzipAtMost(bytes: Uint8Array, max: number): Promise<Uint8Array | null> {
  let at = 0
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(c) {
        if (at >= bytes.length) return c.close()
        c.enqueue(bytes.slice(at, (at += STEP)))
      },
    },
    { highWaterMark: 0 },
  )
  const reader = source.pipeThrough(new DecompressionStream('gzip')).getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    size += r.value.length
    if (size > max) {
      reader.cancel().catch(() => {})
      return null
    }
    chunks.push(r.value)
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

export function isEncryptedBackup(text: string): boolean {
  if (!/"encrypted"\s*:/.test(text.slice(0, 200))) return false
  try {
    const f = JSON.parse(text) as Partial<EncryptedFile>
    return f.app === 'blankleaf' && typeof f.encrypted?.data === 'string'
  } catch {
    return false
  }
}

export async function encryptBackup(text: string, k: BackupKey): Promise<string> {
  const raw = new TextEncoder().encode(text)
  const gzip = canZip()
  const body = gzip ? await through(raw, new CompressionStream('gzip')) : raw
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: AAD },
    k.key,
    body as BufferSource,
  )
  const file: EncryptedFile = {
    app: 'blankleaf',
    encrypted: {
      v: 1,
      salt: k.salt,
      iterations: k.iterations,
      iv: toB64(iv),
      gzip,
      data: toB64Long(new Uint8Array(data)),
    },
  }
  return JSON.stringify(file)
}

/** The salt a backup was encrypted with: the same as this device's key means it can open it. */
export function backupSalt(text: string): string | null {
  try {
    return (JSON.parse(text) as EncryptedFile).encrypted.salt
  } catch {
    return null
  }
}

/**
 * The backup's plain text. Throws WrongPasswordError for a wrong password (or a file changed
 * since it was made), and BackupError for a file too damaged to try or too large to open: one
 * that unpacks to more than `maxBytes` (importing's limit).
 */
export async function decryptBackup(
  text: string,
  with_: string | BackupKey,
  maxBytes = BACKUP_IMPORT_MAX_BYTES,
): Promise<string> {
  let e: EncryptedFile['encrypted']
  let salt: Uint8Array
  let iv: Uint8Array
  let data: Uint8Array
  try {
    e = (JSON.parse(text) as EncryptedFile).encrypted
    // A changed file could ask for any amount of password work: refuse rather than freeze.
    if (!Number.isInteger(e.iterations) || e.iterations < 1 || e.iterations > MAX_ITERATIONS)
      throw new Error('iterations')
    salt = fromB64(e.salt)
    iv = fromB64(e.iv)
    data = fromB64(e.data)
  } catch {
    throw new BackupError('bad-schema')
  }
  let key: CryptoKey
  if (typeof with_ === 'string') key = await deriveKey(with_, salt, e.iterations)
  else if (with_.salt !== e.salt) throw new WrongPasswordError('Made with another password')
  else key = with_.key
  let body: Uint8Array
  try {
    body = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource, additionalData: AAD },
        key,
        data as BufferSource,
      ),
    )
  } catch {
    throw new WrongPasswordError('Wrong password')
  }
  const raw = e.gzip ? await gunzipAtMost(body, maxBytes) : body
  if (!raw)
    throw Object.assign(new BackupError('bad-schema'), {
      message: `This backup is too large to open (over ${maxBytes / 1024 / 1024} MB unpacked).`,
    })
  return new TextDecoder().decode(raw)
}

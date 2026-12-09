import { afterEach, beforeEach } from 'vitest'
import { openDb, type BlankleafDB } from '../src/db/db'
import { registerStorage } from '../src/store/dataReset'

/**
 * A fresh Dexie database for each test, named `${prefix}-<random>`: opened before each test,
 * closed and deleted after it. `register` also makes it the app's storage (registerStorage) for
 * the test; `unregister` (default: same as `register`) clears the registration afterwards.
 *
 * Call it before the file's own hooks: its beforeEach then runs first and, as afterEach hooks run
 * in reverse order, its teardown runs after the file's own cleanup. Returns a getter.
 */
export function withTestDb(
  prefix: string,
  { register = false, unregister = register }: { register?: boolean; unregister?: boolean } = {},
): () => BlankleafDB {
  let db: BlankleafDB | undefined
  beforeEach(() => {
    db = openDb(`${prefix}-${Math.random()}`)
    if (register) registerStorage(db, null)
  })
  afterEach(async () => {
    if (unregister) registerStorage(null, null)
    db!.close()
    await db!.delete()
  })
  return () => db!
}

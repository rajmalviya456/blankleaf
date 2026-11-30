/**
 * A full disk, as Chrome reports one: a transaction that writes aborts at commit with a
 * QuotaExceededError (Dexie hands that on as an AbortError whose `inner` is the quota error).
 * Transactions that only read or delete still go through. Freed again when the test ends, or
 * sooner with the function it returns.
 */
import { onTestFinished } from 'vitest'

/** The parts of fake-indexeddb's transaction used here. */
interface FakeTransaction {
  _start(): void
  _abort(name: string | null): void
  _requests: unknown[]
  _state: string
  error: DOMException | null
  /** Set once it puts or adds a record. */
  wrote?: boolean
}

export function fillDisk(): () => void {
  const tx = IDBTransaction.prototype as unknown as FakeTransaction
  const store = IDBObjectStore.prototype
  const { _start } = tx
  const { put, add } = store
  const writes = (t: IDBTransaction) => ((t as unknown as FakeTransaction).wrote = true)
  store.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
    writes(this.transaction)
    return put.apply(this, args)
  }
  store.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
    writes(this.transaction)
    return add.apply(this, args)
  }
  tx._start = function (this: FakeTransaction) {
    // Nothing left to run: this is where it would commit.
    if (this.wrote && !this._requests.length && this._state !== 'finished') {
      this._abort('QuotaExceededError')
      this.error = new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      return
    }
    _start.call(this)
  }
  let full = true
  const free = () => {
    if (!full) return
    full = false
    tx._start = _start
    store.put = put
    store.add = add
  }
  onTestFinished(free)
  return free
}

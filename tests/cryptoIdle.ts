/**
 * Counts the WebCrypto calls under way, so a test on a fake clock can let them finish before it
 * moves the clock: they run on real threads, and on a busy machine they take as long as they take.
 */
let pending = 0

/** How many calls haven't finished. */
export const cryptoPending = (): number => pending

const proto = Object.getPrototypeOf(crypto.subtle) as Record<string, unknown>
for (const name of [
  'encrypt',
  'decrypt',
  'sign',
  'verify',
  'digest',
  'deriveKey',
  'deriveBits',
  'importKey',
  'exportKey',
  'generateKey',
]) {
  const real = proto[name] as (...args: unknown[]) => Promise<unknown>
  Object.defineProperty(proto, name, {
    configurable: true,
    writable: true,
    value(this: SubtleCrypto, ...args: unknown[]) {
      pending++
      return real.apply(this, args).finally(() => pending--)
    },
  })
}

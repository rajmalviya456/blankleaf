/** localStorage for small plain-string flags, where storage may be blocked (private browsing) or full. */

/** The value saved under `key`; null if there's none or storage can't be read. */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** Save `value` under `key`, if storage takes it: otherwise it's simply not remembered. */
export function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage blocked or full: callers carry on as if it was never saved.
  }
}

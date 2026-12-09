/** A DOMException called `name` (a closed picker's AbortError, say). */
export const isDomError = (e: unknown, name: string): boolean =>
  e instanceof DOMException && e.name === name

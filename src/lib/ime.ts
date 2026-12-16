/**
 * True while an input method (Japanese, Chinese, Korean…) is composing: Enter then only confirms
 * the composed text and must not submit. Takes a browser key event, or a React one (read
 * through its browser event).
 */
export function composing(e: KeyboardEvent | { nativeEvent: KeyboardEvent }): boolean {
  const native = 'nativeEvent' in e ? e.nativeEvent : e
  if (native.isComposing) return true
  // Safari ends composing with an Enter or Escape whose isComposing is already false: only its
  // keyCode, 229, says so. No current property carries it, so this is the one place that reads it.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  return native.keyCode === 229
}

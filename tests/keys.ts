/**
 * A keydown as a browser sends it, with the legacy keyCode some code still has to read (CodeMirror's
 * keymap for other keyboard layouts, Safari's input-method signal, 229). jsdom leaves keyCode out
 * of the init dictionary, so it is set on the event itself.
 */
export function keydown(init: KeyboardEventInit, keyCode?: number): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  if (keyCode !== undefined) Object.defineProperty(e, 'keyCode', { value: keyCode })
  return e
}

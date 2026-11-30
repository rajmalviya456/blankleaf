import { formatShortcut, isPrintKey, matchShortcut, type Shortcut } from './shortcuts'

const k = (code: string, m: Partial<KeyboardEvent> = {}) => ({
  code,
  key: '',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...m,
})

describe('matchShortcut', () => {
  const mod2N: Shortcut = { code: 'KeyN', mod2: true }

  it('Mod2 is Ctrl+Option on mac', () => {
    expect(matchShortcut(k('KeyN', { ctrlKey: true, altKey: true }), mod2N, 'mac')).toBe(true)
  })

  it('mac Option alone does not match Mod2', () => {
    expect(matchShortcut(k('KeyN', { altKey: true }), mod2N, 'mac')).toBe(false)
  })

  it('Mod2 is Alt elsewhere', () => {
    expect(matchShortcut(k('KeyN', { altKey: true }), mod2N, 'other')).toBe(true)
  })

  it('AltGr does not match Mod2', () => {
    const d7: Shortcut = { code: 'Digit7', mod2: true }
    expect(matchShortcut(k('Digit7', { ctrlKey: true, altKey: true }), d7, 'other')).toBe(false)
  })

  it('AltGr does not match a Ctrl shortcut either', () => {
    expect(
      matchShortcut(
        k('KeyK', { ctrlKey: true, altKey: true }),
        { code: 'KeyK', mod: true },
        'other',
      ),
    ).toBe(false)
  })

  it('mod is Cmd on mac and Ctrl elsewhere', () => {
    const modK: Shortcut = { code: 'KeyK', mod: true }
    expect(matchShortcut(k('KeyK', { metaKey: true }), modK, 'mac')).toBe(true)
    expect(matchShortcut(k('KeyK', { ctrlKey: true }), modK, 'mac')).toBe(false)
    expect(matchShortcut(k('KeyK', { ctrlKey: true }), modK, 'other')).toBe(true)
  })

  it('requires shift to match exactly', () => {
    const f: Shortcut = { code: 'KeyF', mod: true, shift: true }
    expect(matchShortcut(k('KeyF', { metaKey: true, shiftKey: true }), f, 'mac')).toBe(true)
    expect(matchShortcut(k('KeyF', { metaKey: true }), f, 'mac')).toBe(false)
    expect(matchShortcut(k('KeyF', { metaKey: true }), { code: 'KeyF', mod: true }, 'mac')).toBe(
      true,
    )
    expect(
      matchShortcut(
        k('KeyF', { metaKey: true, shiftKey: true }),
        { code: 'KeyF', mod: true },
        'mac',
      ),
    ).toBe(false)
  })

  it('a key of its own on a Mac replaces the usual one there', () => {
    const next: Shortcut = { code: 'BracketRight', mod2: true, mac: { code: 'Tab', mod2: true } }
    const tab = k('Tab', { key: 'Tab', ctrlKey: true, altKey: true })
    expect(matchShortcut(tab, next, 'mac')).toBe(true)
    expect(
      matchShortcut(k('BracketRight', { key: ']', ctrlKey: true, altKey: true }), next, 'mac'),
    ).toBe(false)
    expect(matchShortcut(k('BracketRight', { key: ']', altKey: true }), next, 'other')).toBe(true)
    expect(formatShortcut(next, 'mac')).toBe('⌃⌥Tab')
    expect(formatShortcut(next, 'other')).toBe('Alt+]')
  })

  it('plain keys need no modifiers at all', () => {
    expect(matchShortcut(k('F2'), { code: 'F2' }, 'mac')).toBe(true)
    expect(matchShortcut(k('F2', { altKey: true }), { code: 'F2' }, 'mac')).toBe(false)
  })
})

describe('matchShortcut on other keyboard layouts', () => {
  it('Dvorak: Cmd+V (physical Period key) is paste, not zen mode', () => {
    expect(
      matchShortcut(k('Period', { key: 'v', metaKey: true }), { code: 'Period', mod: true }, 'mac'),
    ).toBe(false)
  })

  it('Dvorak: Cmd+X (physical B key) is cut, not the sidebar', () => {
    expect(
      matchShortcut(k('KeyB', { key: 'x', metaKey: true }), { code: 'KeyB', mod: true }, 'mac'),
    ).toBe(false)
  })

  it('Dvorak: the key that types "b" toggles the sidebar', () => {
    expect(
      matchShortcut(k('KeyN', { key: 'b', metaKey: true }), { code: 'KeyB', mod: true }, 'mac'),
    ).toBe(true)
  })

  it('German: Ctrl+- (physical Slash key) stays browser zoom', () => {
    expect(
      matchShortcut(k('Slash', { key: '-', ctrlKey: true }), { code: 'Slash', mod: true }, 'other'),
    ).toBe(false)
  })

  it('shifted letters still match', () => {
    expect(
      matchShortcut(
        k('KeyF', { key: 'F', metaKey: true, shiftKey: true }),
        { code: 'KeyF', mod: true, shift: true },
        'mac',
      ),
    ).toBe(true)
  })

  const altBracket: Shortcut = { code: 'BracketRight', mod2: true }

  it('German and French: Alt + the key US keyboards have ] on, which types + or $ there', () => {
    expect(matchShortcut(k('BracketRight', { key: '+', altKey: true }), altBracket, 'other')).toBe(
      true,
    )
    expect(matchShortcut(k('BracketRight', { key: '$', altKey: true }), altBracket, 'other')).toBe(
      true,
    )
  })

  it('AltGr typing on that key, or typing ] on another, is still typing', () => {
    // German AltGr+9 is ], AltGr + that key is ~.
    expect(
      matchShortcut(k('Digit9', { key: ']', ctrlKey: true, altKey: true }), altBracket, 'other'),
    ).toBe(false)
    expect(
      matchShortcut(
        k('BracketRight', { key: '~', ctrlKey: true, altKey: true }),
        altBracket,
        'other',
      ),
    ).toBe(false)
  })

  it('a key that types a letter or another shortcut’s sign is that key (Dvorak)', () => {
    // Dvorak types w where US keyboards have the comma, and / where they have [.
    expect(
      matchShortcut(k('Comma', { key: 'w', altKey: true }), { code: 'Comma', mod2: true }, 'other'),
    ).toBe(false)
    expect(
      matchShortcut(
        k('BracketLeft', { key: '/', altKey: true }),
        { code: 'BracketLeft', mod2: true },
        'other',
      ),
    ).toBe(false)
  })

  it('with Ctrl or ⌘ the character decides, as the browser’s and the system’s keys do', () => {
    // French: : and ; where US keyboards have . and , (⌘; checks spelling on a Mac).
    expect(
      matchShortcut(
        k('Period', { key: ':', ctrlKey: true }),
        { code: 'Period', mod: true },
        'other',
      ),
    ).toBe(false)
    expect(
      matchShortcut(k('Comma', { key: ';', metaKey: true }), { code: 'Comma', mod: true }, 'mac'),
    ).toBe(false)
  })

  it('falls back to the physical key when the character is composed (mac Option)', () => {
    expect(
      matchShortcut(
        k('KeyN', { key: '˜', ctrlKey: true, altKey: true }),
        { code: 'KeyN', mod2: true },
        'mac',
      ),
    ).toBe(true)
  })
})

describe('isPrintKey', () => {
  it('is ⌘P on a Mac, with or without Shift and Option (⌥⌘P is the system’s print dialog)', () => {
    expect(isPrintKey(k('KeyP', { key: 'p', metaKey: true }), 'mac')).toBe(true)
    expect(isPrintKey(k('KeyP', { key: 'P', metaKey: true, shiftKey: true }), 'mac')).toBe(true)
    expect(isPrintKey(k('KeyP', { key: 'π', metaKey: true, altKey: true }), 'mac')).toBe(true)
    expect(
      isPrintKey(k('KeyP', { key: '∏', metaKey: true, altKey: true, shiftKey: true }), 'mac'),
    ).toBe(true)
  })

  it('is never Control+P on a Mac (the line above, in text)', () => {
    expect(isPrintKey(k('KeyP', { key: 'p', ctrlKey: true }), 'mac')).toBe(false)
    expect(isPrintKey(k('KeyP', { key: 'p', ctrlKey: true, metaKey: true }), 'mac')).toBe(false)
  })

  it('is Ctrl+P elsewhere, with or without Shift and Alt (Ctrl+Shift+P: the system’s dialog)', () => {
    expect(isPrintKey(k('KeyP', { key: 'p', ctrlKey: true }), 'other')).toBe(true)
    expect(isPrintKey(k('KeyP', { key: 'P', ctrlKey: true, shiftKey: true }), 'other')).toBe(true)
    expect(isPrintKey(k('KeyP', { key: 'p', ctrlKey: true, altKey: true }), 'other')).toBe(true)
    expect(isPrintKey(k('KeyP', { key: 'p', altKey: true }), 'other')).toBe(false)
    expect(isPrintKey(k('KeyP', { key: 'p' }), 'other')).toBe(false)
  })

  it('is not AltGr typing a character on the P key (ö on US International)', () => {
    expect(isPrintKey(k('KeyP', { key: 'ö', ctrlKey: true, altKey: true }), 'other')).toBe(false)
  })

  it('goes by the character the key types, as shortcuts do (Dvorak)', () => {
    expect(isPrintKey(k('KeyR', { key: 'p', ctrlKey: true }), 'other')).toBe(true)
    expect(isPrintKey(k('KeyP', { key: 'l', ctrlKey: true }), 'other')).toBe(false)
  })
})

describe('formatShortcut', () => {
  it('formats for mac and other platforms', () => {
    expect(formatShortcut({ code: 'KeyN', mod2: true }, 'mac')).toBe('⌃⌥N')
    expect(formatShortcut({ code: 'KeyN', mod2: true }, 'other')).toBe('Alt+N')
    expect(formatShortcut({ code: 'KeyK', mod: true }, 'mac')).toBe('⌘K')
    expect(formatShortcut({ code: 'KeyF', mod: true, shift: true }, 'mac')).toBe('⌘⇧F')
    expect(formatShortcut({ code: 'KeyF', mod: true, shift: true }, 'other')).toBe('Ctrl+Shift+F')
    expect(formatShortcut({ code: 'KeyT', mod2: true, shift: true }, 'mac')).toBe('⌃⌥⇧T')
    expect(formatShortcut({ code: 'BracketRight', mod2: true }, 'other')).toBe('Alt+]')
    expect(formatShortcut({ code: 'Comma', mod: true }, 'mac')).toBe('⌘,')
    expect(formatShortcut({ code: 'Digit3', mod2: true }, 'mac')).toBe('⌃⌥3')
    expect(formatShortcut({ code: 'F2' }, 'mac')).toBe('F2')
  })
})

import { formatShortcut, matchShortcut } from '../lib/shortcuts'
import { createAppStore, initStore } from '../store/store'
import { COMMANDS, commandEnabled } from './registry'

const key = (c: (typeof COMMANDS)[number]) =>
  c.shortcuts.map(
    (s) =>
      `${s.standaloneOnly ? 'A:' : ''}${s.mod ? 'm' : ''}${s.mod2 ? 'M' : ''}${s.shift ? 's' : ''}${s.code}`,
  )

describe('command registry', () => {
  it('all command ids are unique', () => {
    const ids = COMMANDS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('no two commands share a shortcut', () => {
    const all = COMMANDS.flatMap(key)
    expect(new Set(all).size).toBe(all.length)
  })

  it.each(['mac', 'other'] as const)('no two commands share a key on %s either', (p) => {
    const all = COMMANDS.flatMap((c) => c.shortcuts.map((s) => formatShortcut(s, p)))
    expect(new Set(all).size).toBe(all.length)
  })

  it('no shortcut uses mod+shift+KeyP (Firefox private window)', () => {
    expect(COMMANDS.flatMap(key)).not.toContain('msKeyP')
  })

  it('covers the spec shortcuts', () => {
    const byId = Object.fromEntries(COMMANDS.map((c) => [c.id, key(c)]))
    expect(byId['palette.open']).toContain('mKeyK')
    expect(byId['note.new']).toContain('MKeyN')
    expect(byId['tab.close']).toContain('MKeyW')
    expect(byId['tab.reopen']).toContain('MsKeyT')
    expect(byId['tab.next']).toContain('MBracketRight')
    expect(byId['tab.prev']).toContain('MBracketLeft')
    expect(byId['tab.goto1']).toContain('MDigit1')
    expect(byId['tab.goto9']).toContain('MDigit9')
    expect(byId['view.sidebar']).toContain('mKeyB')
    expect(byId['view.search']).toContain('msKeyF')
    expect(byId['view.zen']).toContain('mPeriod')
    expect(byId['tab.rename']).toContain('F2')
    expect(byId['app.settings']).toContain('mComma')
    expect(byId['app.settings']).toContain('MComma')
  })

  it('Next tab can be pressed on German and French keyboards (Alt+]: + and $ there)', () => {
    const next = COMMANDS.find((c) => c.id === 'tab.next')!.shortcuts[0]
    const alt = { metaKey: false, ctrlKey: false, altKey: true, shiftKey: false }
    expect(matchShortcut({ code: 'BracketRight', key: '+', ...alt }, next, 'other')).toBe(true)
    expect(matchShortcut({ code: 'BracketRight', key: '$', ...alt }, next, 'other')).toBe(true)
  })

  it('binds Cmd/Ctrl+T and +W only inside the installed app', () => {
    const byId = Object.fromEntries(COMMANDS.map((c) => [c.id, key(c)]))
    expect(byId['note.new']).toContain('A:mKeyT')
    expect(byId['tab.close']).toContain('A:mKeyW')
  })

  it('closes the other tabs, or those to the right, from the palette (a Mac has no menu key)', () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const [a, b] = [s().newNote(), s().newNote()]
    s().newNote()
    s().setActive(b)
    const byId = (id: string) => COMMANDS.find((c) => c.id === id)!
    const toRight = byId('tab.closeToRight')
    const others = byId('tab.closeOthers')
    expect(commandEnabled(toRight, s())).toBe(true)
    toRight.run({ store })
    expect(s().session.openTabIds).toEqual([a, b])
    expect(commandEnabled(toRight, s())).toBe(false)
    others.run({ store })
    expect(s().session.openTabIds).toEqual([b])
    expect(commandEnabled(others, s())).toBe(false)
  })

  it('offers neither when every tab it would close is pinned: pinned tabs stay open', () => {
    const store = initStore(createAppStore())
    const s = () => store.getState()
    const [a, b] = [s().newNote(), s().newNote()]
    s().togglePin(a)
    s().togglePin(b)
    s().setActive(a)
    const byId = (id: string) => COMMANDS.find((c) => c.id === id)!
    expect(commandEnabled(byId('tab.closeOthers'), s())).toBe(false)
    expect(commandEnabled(byId('tab.closeToRight'), s())).toBe(false)
  })
})

describe('command titles', () => {
  const title = (id: string) => COMMANDS.find((c) => c.id === id)?.title

  it('use curly apostrophes and quotes, never straight ones', () => {
    expect(COMMANDS.map((c) => c.title).filter((t) => /['"]/.test(t))).toEqual([])
  })

  it('save one note as a file under one verb, Download, and back up under Back up', () => {
    expect([title('note.export'), title('data.exportHtml'), title('data.exportDocx')]).toEqual([
      'Download',
      'Download as web page (.html)',
      'Download as Word (.docx)',
    ])
    expect(title('data.export')).toBe('Back up all notes')
    expect(COMMANDS.map((c) => c.title).filter((t) => /\bexport|save .*as file/i.test(t))).toEqual(
      [],
    )
  })

  it('match what the toolbar and menus call them', () => {
    expect(title('note.print')).toBe('Print or save as PDF…')
    expect(title('note.share')).toBe('Share via link…')
    expect(title('view.wrap')).toBe('Wrap long lines')
    expect(title('view.split.open')).toBe('Open side by side')
    expect(title('view.split.close')).toBe('Close side-by-side note')
    expect(title('tab.closeToRight')).toBe('Close tabs to the right')
  })

  it('end in an ellipsis only when what they open asks for more', () => {
    // These only show something to read.
    expect(title('note.readability')).toBe('Readability')
    expect(title('app.about')).toBe('About Blankleaf')
  })
})

describe('Download all notes as files', () => {
  afterEach(() => {
    vi.doUnmock('../features/export/notesZip')
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it('says so when its code can’t download, and leaves no error unhandled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('../features/export/notesZip', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    const { COMMANDS } = await import('./registry')
    const { toastStore } = await import('../ui/toast')
    const { createAppStore } = await import('../store/store')
    COMMANDS.find((c) => c.id === 'data.zip')!.run({ store: createAppStore() })
    await vi.waitFor(() =>
      expect(toastStore.getState().toasts.map((t) => [t.msg, t.tone])).toEqual([
        ['Couldn’t download your notes as files. Check your connection, then try again.', 'warn'],
      ]),
    )
  })
})

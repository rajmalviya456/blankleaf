import { buildShareLink } from '../share/link'
import { takeShareEntry } from '../share/shareEntry'
import { buildPadLink, parsePadHash } from './link'
import { forgetPadEntry, takePadEntry } from './padEntry'
import { mayJoinPad } from './padEntryGate'

const goTo = (url: string) => history.replaceState(null, '', url)
const here = () => location.pathname + location.search + location.hash
const bytes = () => crypto.getRandomValues(new Uint8Array(32))
const padHash = (hasPassword = false) =>
  new URL(
    buildPadLink('https://x.dev/blankleaf/', {
      key: bytes(),
      exp: 0,
      hasPassword,
      ownerPub: bytes(),
    }),
  ).hash
const shareHash = () =>
  new URL(
    buildShareLink('https://x.dev/blankleaf/', {
      key: bytes(),
      exp: 1794900000,
      hasPassword: false,
    }),
  ).hash

beforeEach(() => {
  sessionStorage.clear()
  goTo('/blankleaf/')
})
afterEach(() => vi.restoreAllMocks())

describe('takePadEntry', () => {
  it('stashes a pad link and strips it from the address bar', () => {
    const hash = padHash(true)
    goTo(`/blankleaf/${hash}`)
    expect(takePadEntry()).toEqual(parsePadHash(hash))
    expect(here()).toBe('/blankleaf/')
    expect(sessionStorage.getItem('blankleaf:pad-entry')).toBe(hash)
    // A reload comes back to the join view: the link waits in this tab.
    expect(takePadEntry()).toEqual(parsePadHash(hash))
  })

  it('an invalid #/p/ link reports invalid', () => {
    for (const cut of ['#/p/AAAA', '#/p/', padHash().slice(0, -3)]) {
      goTo(`/blankleaf/${cut}`)
      expect(takePadEntry(), cut).toBe('invalid')
      expect(here()).toBe('/blankleaf/')
      expect(takePadEntry(), cut).toBeNull()
    }
  })

  it('any other address is left as it is', () => {
    for (const url of ['/blankleaf/', '/blankleaf/#notes', '/blankleaf/?shortcut=new']) {
      goTo(url)
      expect(takePadEntry(), url).toBeNull()
      expect(here()).toBe(url)
    }
  })

  it('once joined or cancelled, a reload opens the notepad', () => {
    goTo(`/blankleaf/${padHash()}`)
    takePadEntry()
    forgetPadEntry()
    expect(takePadEntry()).toBeNull()
  })

  it('a newer link wins: a share link lets go of the waiting pad, and a pad link of a waiting share', () => {
    goTo(`/blankleaf/${padHash()}`)
    takePadEntry()
    goTo(`/blankleaf/${shareHash()}`)
    expect(takePadEntry()).toBeNull()
    // Left for the share entry to read.
    expect(location.hash).not.toBe('')
    expect(takeShareEntry()).toMatchObject({ kind: 'link' })
    const pad = padHash()
    goTo(`/blankleaf/${pad}`)
    expect(takePadEntry()).toEqual(parsePadHash(pad))
    expect(takeShareEntry()).toBeNull()
  })

  it('text shared into the app, or a home-screen shortcut, lets go of the waiting pad', () => {
    goTo(`/blankleaf/${padHash()}`)
    takePadEntry()
    goTo('/blankleaf/?text=hello')
    expect(takePadEntry()).toBeNull()
    goTo('/blankleaf/')
    expect(takePadEntry()).toBeNull()
  })

  it('without session storage (blocked by the browser) a link still opens', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    const hash = padHash()
    goTo(`/blankleaf/${hash}`)
    expect(takePadEntry()).toEqual(parsePadHash(hash))
    expect(takePadEntry()).toBeNull()
    expect(() => forgetPadEntry()).not.toThrow()
  })
})

describe('mayJoinPad', () => {
  it('only a pad link, or one this tab was joining, loads the link reader', () => {
    expect(mayJoinPad()).toBe(false)
    goTo(`/blankleaf/${shareHash()}`)
    expect(mayJoinPad()).toBe(false)
    const hash = padHash()
    goTo(`/blankleaf/${hash}`)
    expect(mayJoinPad()).toBe(true)
    takePadEntry()
    // Out of the address bar, it waits in this tab.
    expect(mayJoinPad()).toBe(true)
    forgetPadEntry()
    expect(mayJoinPad()).toBe(false)
  })
})

import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildShareLink } from './link'
import { takeShareEntry } from './shareEntry'
import { showShareLoadFailed } from './shareLoadFailed'

let el: HTMLElement
beforeEach(() => {
  sessionStorage.clear()
  // The first paint, as index.html has it: hidden from screen readers until the page replaces it.
  el = document.body.appendChild(document.createElement('div'))
  el.innerHTML = '<div id="np-shell" aria-hidden="true"><header>Untitled</header></div>'
  // A share link opened in this tab: its key has left the address bar and waits in the tab.
  const link = new URL(
    buildShareLink('https://x.dev/blankleaf/', {
      key: new Uint8Array(32).fill(7),
      exp: 1794900000,
      hasPassword: false,
    }),
  )
  history.replaceState(null, '', link.pathname + link.hash)
  takeShareEntry()
})
afterEach(() => el.remove())

describe('when the share page’s own code doesn’t download', () => {
  it('says so in place of the first paint, with the focus on its heading', () => {
    showShareLoadFailed(el, vi.fn(), vi.fn())
    expect(el.querySelector('#np-shell')).toBeNull()
    const heading = screen.getByRole('heading', { level: 1, name: 'Couldn’t load the shared note' })
    expect(heading).toHaveFocus()
    expect(screen.getByRole('main')).toContainElement(heading)
    for (const name of ['Reload', 'Go to my notes'])
      expect(screen.getByRole('button', { name })).toHaveAttribute('type', 'button')
  })

  it('Reload keeps the link, so the page comes back to the shared note', async () => {
    const openApp = vi.fn()
    const reload = vi.fn()
    showShareLoadFailed(el, openApp, reload)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledOnce()
    expect(openApp).not.toHaveBeenCalled()
    expect(takeShareEntry()).not.toBeNull()
  })

  it('Go to my notes forgets the link and opens the notepad', async () => {
    const openApp = vi.fn()
    showShareLoadFailed(el, openApp, vi.fn())
    await userEvent.setup().click(screen.getByRole('button', { name: 'Go to my notes' }))
    expect(openApp).toHaveBeenCalledOnce()
    expect(takeShareEntry()).toBeNull()
    // Gone at once, so it can't be pressed twice while the notepad loads.
    expect(el).toBeEmptyDOMElement()
  })
})

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../../app/App'
import { SCHEMA_VERSION } from '../../db/db'
import { ACCENTS } from '../../domain/accents'
import { createAppStore, initStore } from '../../store/store'
import { toastStore } from '../../ui/toast'
import { initMeta } from '../backup/meta'

function setup() {
  const store = initStore(createAppStore())
  store.getState().newNote()
  render(<App />)
  return { s: () => store.getState(), user: userEvent.setup() }
}

const open = (s: ReturnType<typeof setup>['s']) => act(() => s().setUi({ settingsOpen: true }))

describe('SettingsDialog', () => {
  afterEach(() => document.documentElement.removeAttribute('style'))

  it('Ctrl+, (⌘, on Mac) opens settings', async () => {
    setup()
    fireEvent.keyDown(window, { key: ',', code: 'Comma', ctrlKey: true })
    expect(await screen.findByRole('dialog', { name: /settings/i })).toBeInTheDocument()
  })

  it('reads and tabs through the font size controls in the order they’re shown: − size +', async () => {
    const { s } = setup()
    open(s)
    const dialog = await screen.findByRole('dialog', { name: /settings/i })
    const minus = within(dialog).getByRole('button', { name: 'Decrease editor font size' })
    const field = within(dialog).getByRole('spinbutton', { name: 'Editor font size in px' })
    const plus = within(dialog).getByRole('button', { name: 'Increase editor font size' })
    const follows = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(minus, field)).toBe(true)
    expect(follows(field, plus)).toBe(true)
  })

  it('the gear button opens settings', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: /^settings$/i }))
    expect(await screen.findByRole('dialog', { name: /settings/i })).toBeInTheDocument()
  })

  it('changing theme to dark sets data-theme=dark', async () => {
    const { s, user } = setup()
    open(s)
    await user.click(await screen.findByRole('radio', { name: 'Dark' }))
    expect(s().settings.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('changing editor font size updates CSS var', async () => {
    const { s, user } = setup()
    open(s)
    const slider = await screen.findByRole('slider', { name: /editor font size/i })
    fireEvent.change(slider, { target: { value: '18' } })
    expect(s().settings.editorFontSize).toBe(18)
    expect(document.documentElement.style.getPropertyValue('--editor-font-size')).toBe('18px')
    await user.click(screen.getByRole('button', { name: /increase editor font size/i }))
    expect(s().settings.editorFontSize).toBe(19)
  })

  it('toggles editor options', async () => {
    const { s, user } = setup()
    open(s)
    await user.click(await screen.findByRole('switch', { name: /line numbers/i }))
    expect(s().settings.lineNumbers).toBe(false)
    await user.click(screen.getByRole('combobox', { name: /tab size/i }))
    await user.click(await screen.findByRole('option', { name: '4 spaces' }))
    expect(s().settings.tabSize).toBe(4)
    expect(screen.getByRole('combobox', { name: /tab size/i })).toHaveTextContent('4 spaces')
  })

  it('clear all data button stays disabled until "delete" typed', async () => {
    const { s, user } = setup()
    open(s)
    const button = await screen.findByRole('button', { name: /clear all data/i })
    expect(button).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: /type delete/i }), 'delet')
    expect(button).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: /type delete/i }), 'e')
    expect(button).toBeEnabled()
  })

  it('select menus open below their trigger with the same width', async () => {
    const { s, user } = setup()
    open(s)
    await user.click(await screen.findByRole('combobox', { name: /new notes start as/i }))
    const listbox = await screen.findByRole('listbox')
    const content = listbox.closest('[data-side]') as HTMLElement
    expect(content.dataset.side).toBe('bottom')
    expect(content.style.width || content.className).toMatch(/radix-select-trigger-width/)
  })

  it('on a phone, the font size row edits the phone size and leaves the laptop size alone', async () => {
    const { stubMedia } = await import('../../../tests/media')
    const media = stubMedia({ phone: true })
    try {
      const { s, user } = setup()
      open(s)
      const slider = await screen.findByRole('slider', { name: /editor font size/i })
      expect(slider).toHaveAttribute('min', '16')
      await user.click(screen.getByRole('button', { name: /increase editor font size/i }))
      expect(s().settings.phoneEditorFontSize).toBe(17)
      expect(s().settings.editorFontSize).toBe(14)
      expect(screen.getByText(/^On this phone\./)).toBeInTheDocument()
    } finally {
      media.restore()
    }
  })

  it('selects and the size field have outlines that stand out (3:1), not the faint divider colour', async () => {
    const { s } = setup()
    open(s)
    const dialog = await screen.findByRole('dialog', { name: /settings/i })
    const fields = [
      ...within(dialog).getAllByRole('combobox'),
      within(dialog).getByRole('spinbutton', { name: 'Editor font size in px' }),
    ]
    for (const field of fields) {
      expect(field).toHaveClass('border-border-field')
      expect(field).not.toHaveClass('border-border')
      expect(field).not.toHaveClass('border-transparent')
    }
  })

  it('switches and the chosen option show an edge (3:1), not only a faint tint', async () => {
    const { s } = setup()
    open(s)
    const dialog = await screen.findByRole('dialog', { name: /settings/i })
    for (const sw of within(dialog).getAllByRole('switch'))
      expect(sw).toHaveClass('border', 'border-border-field')
    const theme = within(dialog).getByRole('radiogroup', { name: 'Theme' })
    for (const option of within(theme).getAllByRole('radio')) {
      if (option.getAttribute('aria-checked') === 'true')
        expect(option).toHaveClass('ring-1', 'ring-border-field')
      else expect(option).not.toHaveClass('ring-border-field')
    }
  })

  it('a set of options is one Tab stop, and the arrow keys move and choose (radio group)', async () => {
    const { s, user } = setup()
    open(s)
    const dialog = await screen.findByRole('dialog', { name: /settings/i })
    const group = within(dialog).getByRole('radiogroup', { name: 'Theme' })
    const [system, light, dark] = within(group).getAllByRole('radio')
    const stops = () => [system, light, dark].map((r) => r.tabIndex)
    expect(s().settings.theme).toBe('system')
    expect(stops()).toEqual([0, -1, -1])

    act(() => system.focus())
    await user.keyboard('{ArrowRight}')
    expect(s().settings.theme).toBe('light')
    expect(light).toHaveFocus()
    expect(light).toHaveAttribute('aria-checked', 'true')
    expect(stops()).toEqual([-1, 0, -1])
    await user.keyboard('{ArrowDown}')
    expect(dark).toHaveFocus()
    await user.keyboard('{ArrowRight}') // wraps round to the first
    expect(system).toHaveFocus()
    expect(s().settings.theme).toBe('system')
    await user.keyboard('{ArrowLeft}') // and back to the last
    expect(dark).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(light).toHaveFocus()
    await user.keyboard('{Home}')
    expect(system).toHaveFocus()
    await user.keyboard('{End}')
    expect(dark).toHaveFocus()
    expect(s().settings.theme).toBe('dark')

    // Tab leaves the group from the chosen option, and Shift+Tab comes back to it.
    await user.tab()
    expect(group).not.toContainElement(document.activeElement as HTMLElement)
    await user.tab({ shift: true })
    expect(dark).toHaveFocus()
  })

  it('the accent colours are one Tab stop too, and the arrow keys move and choose', async () => {
    const { s, user } = setup()
    open(s)
    const dialog = await screen.findByRole('dialog', { name: /settings/i })
    const group = within(dialog).getByRole('radiogroup', { name: 'Accent colour' })
    const swatches = within(group).getAllByRole('radio')
    swatches.forEach((r, i) => expect(r).toHaveAccessibleName(ACCENTS[i].label))
    const [blue, violet] = swatches
    const pink = swatches[swatches.length - 1]
    const stops = () => swatches.map((r) => r.tabIndex)
    expect(blue).toBeChecked()
    expect(stops()).toEqual([0, -1, -1, -1, -1, -1])

    act(() => blue.focus())
    await user.keyboard('{ArrowRight}')
    expect(s().settings.accent).toBe(ACCENTS[1].value)
    expect(violet).toHaveFocus()
    expect(violet).toBeChecked()
    expect(stops()).toEqual([-1, 0, -1, -1, -1, -1])
    await user.keyboard('{End}')
    expect(pink).toHaveFocus()
    expect(s().settings.accent).toBe(ACCENTS[5].value)
    await user.keyboard('{ArrowDown}') // wraps round to the first
    expect(blue).toHaveFocus()
    expect(s().settings.accent).toBe('')
    await user.keyboard('{ArrowUp}') // and back to the last
    expect(pink).toHaveFocus()
    await user.keyboard('{Home}')
    expect(blue).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(pink).toHaveFocus()

    // Tab leaves the group from the chosen swatch, and Shift+Tab comes back to it.
    await user.tab()
    expect(group).not.toContainElement(document.activeElement as HTMLElement)
    await user.tab({ shift: true })
    expect(pink).toHaveFocus()
  })

  it('the spell check language sits right under the one Spell check switch, and is worded for it', async () => {
    const { s } = setup()
    open(s)
    const dialog = await screen.findByRole('dialog', { name: /settings/i })
    const spell = within(dialog).getByRole('switch', { name: 'Spell check' })
    const language = within(dialog).getByRole('combobox', { name: 'Spell check language' })
    const controls = [...dialog.querySelectorAll('[role="switch"], [role="combobox"]')]
    expect(controls.indexOf(language)).toBe(controls.indexOf(spell) + 1)
    expect(language).toHaveAccessibleDescription(
      'Which dictionary spell check uses. It downloads the first time it’s needed.',
    )
  })

  it('each row’s hint is read out with its control (its accessible description)', async () => {
    const { s, user } = setup()
    open(s)
    const dialog = within(await screen.findByRole('dialog', { name: /settings/i }))
    const live = dialog.getByRole('switch', { name: 'Live Markdown' })
    expect(live).toHaveAccessibleDescription(/formatted as you type/)
    const id = live.getAttribute('aria-describedby')
    await user.click(live)
    expect(live.getAttribute('aria-describedby')).toBe(id)
    expect(dialog.getByRole('combobox', { name: 'Code ruler' })).toHaveAccessibleDescription(
      /keep lines short/,
    )
    expect(dialog.getByRole('radiogroup', { name: 'Editor font' })).toHaveAccessibleDescription(
      /Monospace lines up code/,
    )
    expect(dialog.getByRole('slider', { name: 'Editor font size' })).toHaveAccessibleDescription(
      /For every note/,
    )
    expect(dialog.getByRole('button', { name: 'Back up…' })).toHaveAccessibleDescription(
      /Save all notes to one file/,
    )
    expect(dialog.getByRole('button', { name: 'Set password…' })).toHaveAccessibleDescription(
      /Backups aren’t encrypted/,
    )
    expect(dialog.getByRole('button', { name: 'Choose folder…' })).toHaveAccessibleDescription(
      /Keeps a backup file updated/,
    )
    const warning = /^Permanently deletes every note.*can’t be undone\. Type delete to confirm\.$/
    expect(
      dialog.getByRole('textbox', { name: 'Type delete to confirm' }),
    ).toHaveAccessibleDescription(warning)
    expect(dialog.getByRole('button', { name: 'Clear all data' })).toHaveAccessibleDescription(
      warning,
    )
  })

  it('says how long ago the last backup was, in words, and updates as soon as you back up', async () => {
    const meta = (lastBackupAt: number | null) =>
      initMeta({ schemaVersion: SCHEMA_VERSION, lastBackupAt, welcomeShown: true })
    meta(Date.now() - 3 * 60 * 60_000)
    URL.createObjectURL = vi.fn(() => 'blob:x') as typeof URL.createObjectURL
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const { s, user } = setup()
      open(s)
      const settings = within(await screen.findByRole('dialog', { name: /settings/i }))
      const exportButton = settings.getByRole('button', { name: 'Back up…' })
      expect(exportButton).toHaveAccessibleDescription(/ Last backup 3 hours ago\.$/)
      await user.click(exportButton)
      // Inside Settings, not a second window on top of it.
      const ask = await settings.findByRole('group', {
        name: 'Protect your backups with a password',
      })
      await user.click(within(ask).getByRole('button', { name: 'Back up without a password' }))
      expect(await screen.findByText(/^Backup saved/)).toBeInTheDocument()
      expect(exportButton).toHaveAccessibleDescription(/ Last backup just now\.$/)
    } finally {
      click.mockRestore()
      meta(null)
      act(() => toastStore.getState().clear())
    }
  })

  it('the editor font size can be typed, up to 72', async () => {
    const { s, user } = setup()
    open(s)
    const field = await screen.findByRole('spinbutton', { name: 'Editor font size in px' })
    await user.clear(field)
    await user.type(field, '60{Enter}')
    expect(s().settings.editorFontSize).toBe(60)
    expect(screen.getByRole('slider', { name: /editor font size/i })).toHaveAttribute('max', '72')
  })
})

import { expect, type Page } from '@playwright/test'
import {
  editor,
  joinPad,
  newNote,
  openApp,
  padTest as test,
  peopleButton,
  runCommand,
  scanner,
  settle,
  startPad,
  statusBar,
  stopPad,
} from './helpers'

/** Serious and critical axe problems on the page (the note's own scroller aside, as elsewhere). */
const serious = async (p: Page) => {
  await settle(p)
  return (await scanner(p, ['scrollable-region-focusable']).analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
}

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: start dialog, join view, people list and ended banner (${scheme})`, async ({
    person,
  }) => {
    const owner = await person()
    await owner.emulateMedia({ colorScheme: scheme })
    await openApp(owner)
    await newNote(owner, 'a11y pad')

    // The start dialog, with its password showing.
    await runCommand(owner, 'Start live pad…')
    const start = owner.getByRole('dialog', { name: /^Start live pad/ })
    await expect(start.getByRole('button', { name: 'Start live pad' })).not.toHaveAttribute(
      'aria-disabled',
    )
    await start.getByRole('switch', { name: 'Protect with password' }).click()
    expect(await serious(owner)).toEqual([])
    await owner.keyboard.press('Escape')
    await expect(start).toBeHidden()
    const { link, password } = await startPad(owner, { name: 'Ana', password: true })

    // The join view, asking for the password.
    const guest = await person()
    await guest.emulateMedia({ colorScheme: scheme })
    await guest.goto(link)
    const join = guest.getByRole('dialog', { name: 'Join live pad' })
    await expect(join.getByRole('button', { name: 'Join' })).not.toHaveAttribute('aria-disabled')
    await expect(join.getByRole('textbox', { name: 'Your name' })).toBeFocused()
    expect(await serious(guest)).toEqual([])
    await join.getByRole('button', { name: 'Cancel' }).click()
    await expect(join).toBeHidden()
    await joinPad(guest, link, { name: 'Ben', password: password! })

    // The people list: its rows are big enough to tap (44 px).
    await expect(peopleButton(guest)).toHaveText('Live · 2 here')
    await peopleButton(guest).click()
    const people = guest.getByRole('dialog', { name: 'People here' })
    await expect(people.getByRole('listitem')).toHaveCount(2)
    expect(await serious(guest)).toEqual([])
    for (const row of await people.getByRole('listitem').all())
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await guest.keyboard.press('Escape')
    await expect(people).toBeHidden()

    // The ended banner, with its 44 px action.
    await stopPad(owner)
    const banner = guest.getByRole('region', { name: 'Pad copy' })
    await expect(banner).toBeVisible()
    expect(await serious(guest)).toEqual([])
    const duplicate = banner.getByRole('button', { name: 'Duplicate as my note' })
    expect((await duplicate.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  })
}

test('keyboard only: start a pad, copy its link, open the people list, stop it', async ({
  person,
  browserName,
}) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'keys only')

  await runCommand(owner, 'Start live pad…')
  const dialog = owner.getByRole('dialog', { name: /^Start live pad/ })
  // Focus starts on the name; Tab goes on through Expires, the password switch and Start.
  const name = dialog.getByRole('textbox', { name: 'Your name' })
  await expect(name).toBeFocused()
  // The remembered name ("Guest" the first time) shows once live pads' code is in: replace it.
  await expect(name).toHaveValue('Guest')
  await owner.keyboard.press('ControlOrMeta+a')
  await owner.keyboard.type('Ana')
  await owner.keyboard.press('Tab')
  await expect(dialog.getByRole('radio', { name: 'Never' })).toBeFocused()
  await owner.keyboard.press('Tab')
  await expect(dialog.getByRole('switch', { name: 'Protect with password' })).toBeFocused()
  await owner.keyboard.press('Tab')
  const startButton = dialog.getByRole('button', { name: 'Start live pad' })
  await expect(startButton).toBeFocused()
  await expect(startButton).not.toHaveAttribute('aria-disabled')
  await owner.keyboard.press('Enter')

  const link = dialog.getByRole('textbox', { name: 'Link' })
  await expect(link).toBeVisible()
  const copyLink = dialog.getByRole('button', { name: 'Copy link' })
  // Started, focus stays in the dialog: Tab reaches Copy link.
  for (let i = 0; i < 5 && !(await copyLink.evaluate((el) => el === document.activeElement)); i++)
    await owner.keyboard.press('Tab')
  await expect(copyLink).toBeFocused()
  await owner.keyboard.press('Enter')
  const said = dialog.getByRole('status')
  if (browserName === 'chromium') {
    await expect(said).toHaveText('Link copied')
    expect(await owner.evaluate(() => navigator.clipboard.readText())).toBe(await link.inputValue())
  } else await expect(said).toHaveText(/^(Link copied|Couldn’t copy — select the link)/)

  await owner.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(editor(owner)).toBeFocused()

  // The people list opens and closes from the keyboard, focus going back to its button.
  const people = peopleButton(owner)
  await expect(people).toHaveText('Waiting for someone…')
  await people.focus()
  await owner.keyboard.press('Enter')
  const list = owner.getByRole('dialog', { name: 'People here' })
  await expect(list.getByRole('listitem')).toHaveText(['Ana (you) (owner)'])
  await owner.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await expect(people).toBeFocused()

  await runCommand(owner, 'Stop live pad…')
  const stop = owner.getByRole('dialog', { name: /^Stop live pad/ })
  // Focus starts on Cancel, the safe choice; Tab goes on to Stop.
  await expect(stop.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await owner.keyboard.press('Tab')
  await expect(stop.getByRole('button', { name: 'Stop live pad' })).toBeFocused()
  await owner.keyboard.press('Enter')
  await expect(stop).toBeHidden()
  await expect(statusBar(owner).getByText(/Live ·|Waiting for someone/)).toHaveCount(0)
})

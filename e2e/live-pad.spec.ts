import { expect, type Page } from '@playwright/test'
import {
  addToPad,
  editor,
  joinPad,
  nameAs,
  newNote,
  openApp,
  padTest as test,
  peopleButton,
  startPad,
  statusBar,
  stopPad,
  tabs,
} from './helpers'

// Each person is a browser context of their own (their own notes and pads), joined to the
// others through the test's relay instead of the public PeerJS server (see PadBridge).

/** The note's text as its editor shows it, without the other people's cursors and names. */
const text = (page: Page) =>
  editor(page).evaluate((el) =>
    [...el.querySelectorAll('.cm-line')]
      .map((line) => {
        const copy = line.cloneNode(true) as Element
        copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove())
        return copy.textContent ?? ''
      })
      .join('\n'),
  )

test('owner starts a pad, a guest joins with the password, both type and see each other', async ({
  person,
}) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'interview pad\nquestion one')
  const { link, password } = await startPad(owner, { name: 'Ana', password: true })
  expect(link).toContain('#/p/')
  await expect(peopleButton(owner)).toHaveText('Waiting for someone…')

  const guest = await person()
  await joinPad(guest, link, { name: 'Ben', password: password! })
  await expect(editor(guest)).toContainText('question one')
  await expect(peopleButton(guest)).toHaveText('Live · 2 here')
  await expect(peopleButton(owner)).toHaveText('Live · 2 here')
  // In the guest's note list, as a note of their own.
  await expect(tabs(guest).filter({ hasText: 'interview pad' })).toHaveAttribute(
    'aria-selected',
    'true',
  )

  await addToPad(guest, '\nanswer from Ben')
  await expect(editor(owner)).toContainText('answer from Ben')
  await addToPad(owner, '\nfollow-up from Ana')
  await expect(editor(guest)).toContainText('follow-up from Ana')
})

/** The guest's join dialog for `link`, named, with its password field and Join button. */
async function joinDialog(guest: Page, link: string) {
  await guest.goto(link)
  const dialog = guest.getByRole('dialog', { name: 'Join live pad' })
  await nameAs(dialog.getByRole('textbox', { name: 'Your name' }), 'Ben')
  return {
    dialog,
    field: dialog.getByLabel('Password'),
    join: dialog.getByRole('button', { name: 'Join' }),
    status: dialog.getByRole('status'),
  }
}

test('a wrong password is turned away, then the right one gets in at once', async ({ person }) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'locked away')
  const { link, password } = await startPad(owner, { name: 'Ana', password: true })

  const guest = await person()
  const { dialog, field, join, status } = await joinDialog(guest, link)
  await field.fill('not-the-password')
  await expect(join).not.toHaveAttribute('aria-disabled')
  await join.click()
  // Read out with the field, which keeps focus; one wrong guess has no cool-down.
  await expect(status).toHaveText('That password isn’t right. Try again.')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText(/^Try again in/)).toHaveCount(0)
  await expect(editor(guest)).not.toContainText('locked away')

  await field.fill(password!)
  await expect(join).not.toHaveAttribute('aria-disabled')
  await join.click()
  await expect(dialog).toBeHidden()
  await expect(editor(guest)).toContainText('locked away')
})

test('five wrong passwords start a cool-down that holds Join back', async ({ person }) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'locked away')
  const { link } = await startPad(owner, { name: 'Ana', password: true })

  const guest = await person()
  const { dialog, field, join, status } = await joinDialog(guest, link)
  for (let i = 1; i <= 5; i++) {
    await field.fill(`wrong guess ${i}`)
    await expect(join).toBeEnabled()
    await expect(join).not.toHaveAttribute('aria-disabled')
    await join.click()
    if (i === 5) break
    await expect(status).toHaveText('That password isn’t right. Try again.')
    await expect(dialog.getByText(/^Try again in/)).toHaveCount(0)
  }
  // The fifth: a countdown, and Join unavailable until it ends (not waited out here).
  await expect(status).toHaveText('That password isn’t right.')
  await expect(dialog.getByText(/^Try again in \d+:\d\d\.$/)).toBeVisible()
  await expect(join).toBeDisabled()
  await expect(field).toBeFocused()
  await expect(editor(guest)).not.toContainText('locked away')
})

test('the owner and a guest typing at once end with the same text', async ({ person }) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'together')
  const { link } = await startPad(owner, { name: 'Ana' })
  const guest = await person()
  await joinPad(guest, link, { name: 'Ben' })
  await expect(peopleButton(owner)).toHaveText('Live · 2 here')

  // Each on a line of their own, typing at the same time.
  await addToPad(owner, '\n')
  await expect.poll(() => text(guest)).toBe('together\n')
  await Promise.all([
    addToPad(owner, 'ana ana ana ana'),
    (async () => {
      await editor(guest).click()
      await guest.keyboard.press('ControlOrMeta+Home')
      await guest.keyboard.press('End')
      await guest.keyboard.type(' ben ben ben ben')
    })(),
  ])
  await expect(editor(owner)).toContainText('ana ana ana ana')
  await expect(editor(owner)).toContainText('together ben ben ben ben')
  await expect.poll(async () => (await text(guest)) === (await text(owner))).toBe(true)
  await expect(editor(guest)).toContainText('ana ana ana ana')
})

test('the people list says who is here, "(you)" and "(owner)"', async ({ person }) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'who is here')
  const { link } = await startPad(owner, { name: 'Ana' })
  const guest = await person()
  await joinPad(guest, link, { name: 'Ben' })

  await expect(peopleButton(guest)).toHaveText('Live · 2 here')
  await peopleButton(guest).click()
  const list = guest
    .getByRole('dialog', { name: 'People here' })
    .getByRole('list', { name: 'People in this pad' })
  await expect(list.getByRole('listitem')).toHaveText(['Ben (you)', 'Ana (owner)'])

  await peopleButton(owner).click()
  await expect(
    owner.getByRole('list', { name: 'People in this pad' }).getByRole('listitem'),
  ).toHaveText(['Ana (you) (owner)', 'Ben'])
})

test('a guest waits for someone in the pad until the owner comes back', async ({ person }) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'back soon')
  const { link } = await startPad(owner, { name: 'Ana' })
  await owner.close()

  const guest = await person()
  await guest.goto(link)
  const dialog = guest.getByRole('dialog', { name: 'Join live pad' })
  await nameAs(dialog.getByRole('textbox', { name: 'Your name' }), 'Ben')
  const join = dialog.getByRole('button', { name: 'Join' })
  await expect(join).not.toHaveAttribute('aria-disabled')
  await join.click()
  await expect(dialog.getByRole('status')).toHaveText('Waiting for someone in this pad…')
  // Nothing to type into before the pad arrives.
  await expect(dialog).toBeVisible()

  // The owner opens Blankleaf again (same browser, same storage): their pad comes back up.
  const back = await owner.context().newPage()
  await openApp(back)
  await expect(dialog).toBeHidden()
  await expect(editor(guest)).toContainText('back soon')
  await expect(peopleButton(guest)).toHaveText('Live · 2 here')
})

test('a late guest gets the pad from another guest while the owner is closed', async ({
  person,
}) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'passed along')
  const { link } = await startPad(owner, { name: 'Ana' })
  const first = await person()
  await joinPad(first, link, { name: 'Ben' })
  await addToPad(first, '\nfrom Ben')
  await expect(editor(owner)).toContainText('from Ben')

  await owner.close()
  await expect(peopleButton(first)).toHaveText('Waiting for someone…')

  const late = await person()
  await joinPad(late, link, { name: 'Cy' })
  await expect(editor(late)).toContainText('passed along')
  await expect(editor(late)).toContainText('from Ben')
  await expect(peopleButton(first)).toHaveText('Live · 2 here')
  await addToPad(late, '\nfrom Cy')
  await expect(editor(first)).toContainText('from Cy')
})

test('owner stops: the guest gets the ended banner and can duplicate', async ({ person }) => {
  const owner = await person()
  await openApp(owner)
  await newNote(owner, 'last words')
  const { link } = await startPad(owner, { name: 'Ana' })
  const guest = await person()
  await joinPad(guest, link, { name: 'Ben' })
  await expect(peopleButton(owner)).toHaveText('Live · 2 here')

  await stopPad(owner)
  // The owner's note is an ordinary note again, still editable.
  await expect(statusBar(owner).getByText(/Live ·|Sharing ended/)).toHaveCount(0)
  await addToPad(owner, '\nstill mine')
  await expect(editor(owner)).toContainText('still mine')

  const banner = guest.getByRole('region', { name: 'Pad copy' })
  await expect(banner).toContainText(/^Sharing ended by the owner on .+\. This is your copy\./)
  await expect(statusBar(guest)).toContainText('Sharing ended')
  await expect(editor(guest)).toHaveAttribute('aria-readonly', 'true')
  await expect(editor(guest)).not.toContainText('still mine')
  // Typing changes nothing in the ended copy.
  const ended = await text(guest)
  await addToPad(guest, 'typed after the end')
  expect(await text(guest)).toBe(ended)

  await banner.getByRole('button', { name: 'Duplicate as my note' }).click()
  await expect(tabs(guest).filter({ hasText: 'last words (copy)' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(guest.getByRole('region', { name: 'Pad copy' })).toHaveCount(0)
  await editor(guest).click()
  await guest.keyboard.press('ControlOrMeta+End')
  await guest.keyboard.type('\nmy own now')
  await expect(editor(guest)).toContainText('my own now')
})

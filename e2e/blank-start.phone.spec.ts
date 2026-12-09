import { expect, test } from '@playwright/test'
import { editor, newPhoneNote, openLibrary, openPhoneApp } from './helpers'

test('on a phone, opening the address starts blank and the Library has old notes', async ({
  page,
}) => {
  await openPhoneApp(page)
  await newPhoneNote(page, 'note from earlier')
  await page.waitForTimeout(600)
  await openPhoneApp(page)
  await expect(editor(page)).not.toContainText('note from earlier')
  const library = await openLibrary(page)
  await library
    .getByText(/note from earlier/)
    .first()
    .tap()
  await expect(editor(page)).toContainText('note from earlier')
})

import { expect, test } from '@playwright/test'
import { newNote, openApp, tabList } from './helpers'

test('tabs cut off at an edge fade out there, so it’s clear there are more', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openApp(page)
  for (let i = 1; i <= 12; i++) await newNote(page, `A fairly long note title number ${i}`)
  await tabList(page).evaluate((el) => (el.scrollLeft = el.scrollWidth))
  await expect(tabList(page)).toHaveAttribute('data-fade', 'start')
  await tabList(page).evaluate((el) => (el.scrollLeft = 0))
  await expect(tabList(page)).toHaveAttribute('data-fade', 'end')
  await tabList(page).evaluate((el) => (el.scrollLeft = 200))
  await expect(tabList(page)).toHaveAttribute('data-fade', 'both')
  const mask = await tabList(page).evaluate((el) => getComputedStyle(el).maskImage)
  expect(mask).toContain('linear-gradient')
})

test('no fade while every tab fits', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 })
  await openApp(page)
  await newNote(page, 'Just one')
  await expect(tabList(page)).not.toHaveAttribute('data-fade', /.+/)
})

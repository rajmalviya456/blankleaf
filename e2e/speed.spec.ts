import { expect, test } from '@playwright/test'
import { openApp, paste, statusBar, tabs } from './helpers'

// Typing must never wait for the extras: the preview, spell check, links and the word count all
// catch up when typing pauses. The page stalling on keystrokes means one of them ran on each.
test('typing in a big note with every extra on never blocks the page', async ({ page }) => {
  // A slow CI runner needs several seconds for each step; what is measured (the page never
  // stalling while typing) does not depend on the time limit.
  test.setTimeout(60_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await openApp(page)
  // 40 notes in one go, as files: typing each by hand took most of the time limit in WebKit.
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const chooser = page.waitForEvent('filechooser')
  await settings.getByRole('button', { name: 'Import…' }).click()
  await (
    await chooser
  ).setFiles(
    Array.from({ length: 40 }, (_, i) => ({
      name: `Note ${i}.md`,
      mimeType: 'text/markdown',
      buffer: Buffer.from(`Note ${i}\n\nSee [[Note ${(i + 1) % 40}]].`),
    })),
  )
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  // The Welcome note is open too.
  await expect(tabs(page)).toHaveCount(41, { timeout: 20_000 })
  let big = '# Big note\n\n'
  for (let i = 0; big.length < 150_000; i++)
    big += `## Part ${i}\n\nSome words with a typo teh and a link to [[Note ${i % 40}]].\n\n- [ ] item ${i}\n\n`
  await page.getByRole('button', { name: 'New note' }).first().click()
  await page.locator('.cm-content').click()
  // A real paste, the way the clipboard delivers it.
  const pasteStarted = Date.now()
  await paste(page, big)
  await expect(page.locator('.cm-content')).toContainText('## Part')
  expect(Date.now() - pasteStarted).toBeLessThan(3000)
  await page.keyboard.press('ControlOrMeta+K')
  await page.getByRole('combobox').fill('Toggle spell check')
  await page.keyboard.press('Enter')
  await page.getByRole('radio', { name: 'Split' }).click()
  await expect(page.locator('.np-misspelled').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.md-preview h2').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  // To the top by keyboard: a click there lands while Chromium is still scrolling, selects from
  // the top to the end, and the typing then replaces the note instead of adding to it.
  await page.locator('.cm-content').first().focus()
  await page.keyboard.press('ControlOrMeta+Home')
  await expect(page.locator('.cm-content')).toContainText('# Big note')
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(500)

  await page.evaluate(() => {
    const w = window as unknown as { stalls: number[] }
    w.stalls = []
    const note = (ms: number) => {
      if (ms > 100) w.stalls.push(Math.round(ms))
    }
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) note(e.duration)
      }).observe({ type: 'longtask' })
      return
    }
    // Only Chromium reports long tasks: elsewhere, a timer due every few milliseconds runs late
    // when the page is busy.
    let last = performance.now()
    const tick = () => {
      const now = performance.now()
      note(now - last)
      last = now
      setTimeout(tick, 4)
    }
    tick()
  })
  await page.keyboard.type('typing along at a steady pace without stopping', { delay: 40 })
  const stalls = await page.evaluate(() => (window as unknown as { stalls: number[] }).stalls)
  // It was typed into the big note.
  await expect(page.locator('.cm-content')).toContainText('without stopping')
  await expect(statusBar(page)).toContainText(/150,\d{3} chars/)
  // Work done on each keystroke stalls most of the 46; a busy machine can cause a few by itself.
  expect(stalls.length, `stalls (ms): ${stalls.join(', ')}`).toBeLessThan(10)
})

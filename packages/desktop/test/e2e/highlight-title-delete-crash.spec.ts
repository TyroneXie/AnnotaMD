import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

// A removed block can still have a render frame queued — resolving a typed URL's
// title schedules one. Rendering it walks `path` up an ancestor chain that no
// longer reaches the document, which used to crash the renderer with
// "Cannot destructure property 'path' of 'this.parent' as it is null".
const URL = 'https://code.claude.com/docs/zh-CN/prompt-caching'

test('deleting a highlight block while its title resolves keeps the renderer alive', async() => {
  const { app, page } = await launchWithMarkdown('# H\n\n> [!HIGHLIGHT]\n> seed\n', {
    suppressErrorDialog: true
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(String(error)))
  try {
    await app.evaluate(({ ipcMain }, payload) => {
      ipcMain.removeHandler('annotamd::shell::get-link-metadata')
      ipcMain.handle('annotamd::shell::get-link-metadata', () =>
        new Promise(resolve => setTimeout(() => resolve({ title: payload.title, icon: '' }), 1500))
      )
    }, { title: 'Late Title' })

    const seed = page.locator('.mu-highlight-block .mu-content').first()
    await seed.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type(URL, { delay: 3 })
    await page.keyboard.press('Enter')

    // Remove the line while the title request is still in flight.
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(150)
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(150)
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(2500)

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

const URL = 'https://code.claude.com/docs/zh-CN/prompt-caching#switching-models'
const TITLE = 'Claude Code 键入标题'

// A bare URL typed as the whole line must behave like a pasted one: the block
// becomes a title link. This covers the highlight block, where a pasted URL
// already worked but a typed one stayed raw.
test('typing a standalone URL inside a highlight block resolves its title', async() => {
  const { app, page } = await launchWithMarkdown('# Highlight\n\n> [!HIGHLIGHT]\n> seed\n', {
    suppressErrorDialog: true
  })
  try {
    await app.evaluate(({ ipcMain }, payload) => {
      ipcMain.removeHandler('annotamd::shell::get-link-metadata')
      ipcMain.handle('annotamd::shell::get-link-metadata', () => ({ title: payload.title, icon: '' }))
    }, { title: TITLE })

    const seed = page.locator('.mu-highlight-block .mu-content').first()
    await seed.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await page.keyboard.type(URL, { delay: 5 })
    await page.keyboard.press('Enter')

    await expect(page.locator('.editor-component')).toContainText(TITLE, { timeout: 8000 })
  } finally {
    await app.close()
  }
})

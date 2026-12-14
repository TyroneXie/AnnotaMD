import { expect, test, type Page } from '@playwright/test'
import { expectNoRendererErrors, getMarkdownContent, launchWithMarkdown, sendIpcToRenderer } from './helpers'

async function selectText(page: Page, start: string, end: string) {
  await page.locator('.editor-component').evaluate((root, [first, last]) => {
    root.focus()
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let anchor: Node | null = null
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (!node.parentElement?.closest('.mu-content')) continue
      if (node.textContent === first) anchor = node
      if (anchor && node.textContent === last) {
        window.getSelection()?.setBaseAndExtent(anchor, 0, node, last.length)
        return
      }
    }
    throw new Error('Selection endpoints not found')
  }, [start, end])
}

test('deleting a heading through the last body paragraph leaves no blank heading and undoes once', async() => {
  const markdown = '# 打法\n\n多发点\n\n大幅a\n\n大幅\n\n大\n\n# 大幅啊\n'
  const { app, page } = await launchWithMarkdown(markdown, { suppressErrorDialog: true })
  try {
    const blocks = page.locator('.editor-component .mu-container > :is(h1, p)')
    const firstTop = () => blocks.first().evaluate(node => node.getBoundingClientRect().top)
    const originalTop = await firstTop()
    await selectText(page, '打法', '大')
    await page.keyboard.press('Backspace')
    await expect(blocks).toHaveCount(1)
    await expect(blocks.first()).toContainText('大幅啊')
    expect(await firstTop()).toBeCloseTo(originalTop, 0)
    await expect.poll(() => blocks.first().evaluate(node => {
      const selection = window.getSelection()
      return selection?.isCollapsed && node.contains(selection.anchorNode)
    })).toBe(true)
    // The DOM changes synchronously, but undo history follows the next JSON state commit.
    await expect.poll(() => blocks.first().locator('.mu-content').evaluate(element => {
      const block = Reflect.get(element, '__MUYA_BLOCK__')
      return block.muya.getMarkdown().trim()
    })).toBe('# 大幅啊')
    await sendIpcToRenderer(app, 'annotamd::editor-edit-action', 'undo')
    await expect(blocks.first()).toContainText('打法')
    expect((await getMarkdownContent(page, app)).trim()).toBe(markdown.trim())
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('normal copy gives external apps three lines and pastes back as three blocks', async() => {
  const { app, page } = await launchWithMarkdown('大幅a\n\n大幅\n\n大\n\ntarget\n', { suppressErrorDialog: true })
  try {
    await selectText(page, '大幅a', '大')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.copy())
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('大幅a\n大幅\n大')
    await selectText(page, 'target', 'target')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.paste())
    await expect(page.locator('.editor-component .mu-paragraph-content')).toHaveText(['大幅a', '大幅', '大', '大幅a', '大幅', '大'])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

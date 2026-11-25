import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

// Inline markers render as zero-width `.mu-hide` spans, so selecting a run's
// visible text never includes them. Deleting that selection used to leave the
// empty pair behind: `****`, `` `` ``, `$$` or a bare `(url)` next to `[](url)`.

const selectVisible = async(page: Page, label: string) => {
  await page.evaluate((text) => {
    const root = document.querySelector('.editor-component') as HTMLElement | null
    if (!root) throw new Error('editor unavailable')
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let target: Text | null = null
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.data.includes(text)) { target = node; break }
    }
    if (!target) throw new Error(`text not found: ${text}`)
    const start = target.data.indexOf(text)
    const range = document.createRange()
    range.setStart(target, start)
    range.setEnd(target, start + text.length)
    root.focus({ preventScroll: true })
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    root.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true, cancelable: true }))
  }, label)
  await page.waitForTimeout(150)
}

const editorText = (page: Page) => page.locator('.editor-component').innerText()

const CASES = [
  { name: 'strong', markdown: '**bold**', visible: 'bold', leftover: '****' },
  { name: 'em', markdown: '*ital*', visible: 'ital', leftover: '**' },
  { name: 'del', markdown: '~~gone~~', visible: 'gone', leftover: '~~~~' },
  { name: 'inline code', markdown: '`code`', visible: 'code', leftover: '``' },
  { name: 'inline math', markdown: '$x+1$', visible: 'x+1', leftover: '$$' },
  { name: 'link', markdown: '[label text](https://example.com/page)', visible: 'label text', leftover: 'example.com' }
]

for (const item of CASES) {
  test(`deleting the visible ${item.name} run leaves no markers`, async() => {
    const { app, page } = await launchWithMarkdown(`# T\n\n${item.markdown}\n`, {
      suppressErrorDialog: true
    })
    try {
      await selectVisible(page, item.visible)
      await page.keyboard.press('Backspace')
      await page.waitForTimeout(250)

      const text = await editorText(page)
      expect(text).not.toContain(item.leftover)
      expect(text).not.toContain(item.visible)
    } finally {
      await app.close()
    }
  })
}

test('keeps the markers when only part of the run is deleted', async() => {
  const { app, page } = await launchWithMarkdown('# T\n\n**bold**\n', { suppressErrorDialog: true })
  try {
    await selectVisible(page, 'ol')
    await page.keyboard.press('Backspace')
    await page.waitForTimeout(250)

    const text = await editorText(page)
    expect(text).toContain('bd')
    await expect(page.locator('.editor-component strong').first()).toHaveText('bd')
  } finally {
    await app.close()
  }
})

test('typing over the whole run keeps the formatting', async() => {
  const { app, page } = await launchWithMarkdown('# T\n\n**bold**\n', { suppressErrorDialog: true })
  try {
    await selectVisible(page, 'bold')
    await page.keyboard.type('new')
    await page.waitForTimeout(250)

    await expect(page.locator('.editor-component strong').first()).toHaveText('new')
  } finally {
    await app.close()
  }
})

test('cutting a link label leaves no empty link', async() => {
  const { app, page } = await launchWithMarkdown('# T\n\n[label text](https://example.com/page)\n', {
    suppressErrorDialog: true
  })
  try {
    await selectVisible(page, 'label text')
    await page.keyboard.press('Meta+x')
    await page.waitForTimeout(300)

    const text = await editorText(page)
    expect(text).not.toContain('example.com')
    expect(text).not.toContain('label text')
  } finally {
    await app.close()
  }
})

import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expectNoRendererErrors, launchWithDoc, launchWithMarkdown, sendIpcToRenderer, setSourceMarkdown } from './helpers'

const modifier = process.platform === 'darwin' ? 'Meta+Alt' : 'Alt'
const title = '6.6 Travel Guide 春日游览路线，沿河步行至图书馆 【北岸 | 公园 | 地图】'
const slug = '66-travel-guide-春日游览路线沿河步行至图书馆-北岸--公园--地图'
const filler = Array.from({ length: 50 }, (_, i) => `Paragraph ${i}.`).join('\n\n')
const scroll = (page: Page) => page.locator('.mu-editor').evaluate(el => el.scrollTop)
const click = (page: Page, label: string) => page.locator('span.mu-link').filter({ hasText: label }).first()
  .dispatchEvent('click', { metaKey: true, ctrlKey: true })

const fixture = () => {
  const root = mkdtempSync(path.join(tmpdir(), 'markdown-links-'))
  const source = path.join(root, '目录', 'index.md')
  const target = path.join(root, '测试 #1.md')
  mkdirSync(path.dirname(source))
  writeFileSync(source, `# Index\n\n${filler}\n\n| Issue |\n| --- |\n| [6.6](../测试%20%231.md?view=1#${slug}) |\n\n[第二项](${pathToFileURL(target).href}#中文-1)\n\n[旧标题](../测试%20%231.md#不存在)\n\n[行号](../测试%20%231.md#L30-L32)\n\n[缺失](missing.md#中文)\n\n[未保存](../测试%20%231.md#新标题)\n\n[冒号](../测试%20%231.md:123)\n\n${filler}`)
  writeFileSync(target, `# 中文\n\n${filler}\n\n### ${title}\n\n${filler}\n\n## 中文\n\n${filler}`)
  return { root, source, target }
}

test('table link opens a local document at its Unicode heading, then supports back and forward', async() => {
  const { root, source } = fixture()
  const { app, page } = await launchWithDoc(source, { suppressErrorDialog: true })
  try {
    await page.locator('td span.mu-link').scrollIntoViewIfNeeded()
    const original = await scroll(page)
    expect(original).toBeGreaterThan(500)
    await page.locator('td span.mu-link').click()
    const heading = page.locator('.mu-container > h3')
    await expect(heading).toContainText(title)
    await expect(heading).toBeInViewport()
    const landed = await scroll(page)
    expect(landed).toBeGreaterThan(500)
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await expect.poll(() => scroll(page)).toBeCloseTo(original, 0)
    await page.keyboard.press(`${modifier}+ArrowRight`)
    await expect.poll(() => scroll(page)).toBeCloseTo(landed, 0)
    await expect(heading).toBeInViewport()
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await click(page, '第二项')
    await expect(page.locator('.mu-container > h2')).toBeInViewport()
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await click(page, '6.6')
    await expect(heading).toBeInViewport()
    await expect(page.locator('.tabs-container > li')).toHaveCount(2)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('last rapid click wins, invalid anchors keep the file, and source ranges are selected', async() => {
  const { root, source } = fixture()
  const { app, page } = await launchWithDoc(source, { suppressErrorDialog: true })
  try {
    await page.locator('td span.mu-link').waitFor()
    await page.evaluate(() => {
      for (const el of Array.from(document.querySelectorAll('span.mu-link')).slice(0, 2)) {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true, ctrlKey: true }))
      }
    })
    await expect(page.locator('.mu-container > h2')).toBeInViewport()
    await expect(page.locator('.tabs-container .filename')).toHaveCount(2)
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await click(page, '旧标题')
    await expect(page.locator('.mu-container > h3')).toContainText(title)
    await expect(page.getByText(/Heading or anchor not found|找不到该标题或锚点/).first()).toBeVisible()
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await click(page, '缺失')
    await expect(page.getByText(/File not found|文件不存在/).first()).toBeVisible()
    await expect(page.locator('.mu-container > h1')).toContainText('Index')
    await click(page, '行号')
    const cm = page.locator('.source-code .CodeMirror')
    await expect(cm).toBeVisible()
    const selection = () => cm.evaluate(el => {
      const code = (el as HTMLElement & { CodeMirror: { getCursor: (end: string) => { line: number } } }).CodeMirror
      return [code.getCursor('from').line, code.getCursor('to').line]
    })
    await expect.poll(selection).toEqual([29, 31])
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await expect(page.locator('.mu-container > h1')).toContainText('Index')
    await click(page, '冒号')
    await expect(cm).toBeVisible()
    await expect.poll(selection).toEqual([122, 122])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('same-document fragments resolve Chinese, English, inline code and explicit HTML anchors', async() => {
  const doc = `[中文](#%E4%B8%AD%E6%96%87) [code](#use-foo) [custom](#fixed) [named](#part-2)\n\n${filler}\n\n## 中文\n\n${filler}\n\n### Use \`foo\`\n\n${filler}\n\n<a id="fixed">Anchor</a>\n\n${filler}\n\n<a name="part-2">Part</a>\n\n${filler}`
  const { app, page } = await launchWithMarkdown(doc, { suppressErrorDialog: true })
  try {
    for (const [label, selector] of [
      ['中文', 'h2'], ['code', 'h3'], ['custom', '[id="fixed"]'],
      ['named', '[data-mu-anchor-name="part-2"]'], ['中文', 'h2']
    ]) {
      await click(page, label)
      await expect(page.locator(`.mu-container ${selector}`).first()).toBeInViewport()
    }
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('reuses an unsaved title and copies its portable address from the referring directory', async() => {
  const { root, source, target } = fixture()
  const { app, page } = await launchWithDoc(source, { suppressErrorDialog: true })
  try {
    await sendIpcToRenderer(app, 'annotamd::user-preference', { autoSave: false })
    // Intercept only this test process, never touch the system clipboard.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeAllListeners('annotamd::clipboard::write-text')
      ipcMain.on('annotamd::clipboard::write-text', (_, value) => { process.env.TEST_COPIED_LINK = value })
    })
    await click(page, '6.6')
    await expect(page.locator('.mu-container > h3')).toBeInViewport()
    const original = readFileSync(target, 'utf8')
    await setSourceMarkdown(page, app, original.replace(title, '新标题'))
    await expect(page.locator('.mu-container > h3')).toContainText('新标题')
    await expect(page.locator('.tabs-container > li.active')).toHaveClass(/unsaved/)
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    const link = page.locator('span.mu-link').filter({ hasText: '未保存' })
    await link.hover()
    await expect(page.locator('.mu-link-tools-container .link-address-text')).toContainText('新标题')
    await click(page, '未保存')
    await expect(page.locator('.mu-container > h3')).toBeInViewport()
    await expect(page.locator('.tabs-container > li')).toHaveCount(2)
    await expect(page.locator('.tabs-container > li.active')).toHaveClass(/unsaved/)
    const copy = page.locator('h3 .mu-copy-header-link')
    await copy.dispatchEvent('click', { shiftKey: true })
    const copied = () => app.evaluate(() => process.env.TEST_COPIED_LINK)
    await expect.poll(copied).toBe(`../${encodeURIComponent('测试 #1.md')}#新标题`)
    await copy.dispatchEvent('click')
    await expect.poll(copied).toBe('#新标题')
    expect(readFileSync(target, 'utf8')).toBe(original)
    await expectNoRendererErrors(app)
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(win => win.destroy()))
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('manual tab changes cancel a delayed link even after returning to the source', async() => {
  const { root, source } = fixture()
  const { app, page } = await launchWithDoc(source, { suppressErrorDialog: true })
  try {
    await sendIpcToRenderer(app, 'annotamd::new-untitled-tab', true, '')
    const tabs = page.locator('.tabs-container > li')
    await expect(tabs).toHaveCount(2)
    await tabs.first().dispatchEvent('click')
    await expect(page.locator('td span.mu-link')).toBeAttached()
    await app.evaluate(({ ipcMain }) => {
      const channel = 'annotamd::format-link-click'
      const handlers = ipcMain.listeners(channel)
      ipcMain.removeAllListeners(channel)
      ipcMain.once(channel, (event, payload) => {
        ipcMain.once('test-release-link', () => handlers.forEach(handler => handler(event, payload)))
      })
      ipcMain.once('annotamd::window-tab-closed', () => { process.env.TEST_RELEASED_WATCHER = 'yes' })
    })
    await click(page, '6.6')
    await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('test-release-link'))).toBe(1)
    await tabs.last().dispatchEvent('click')
    await expect(tabs.last()).toHaveClass(/active/)
    await tabs.first().dispatchEvent('click')
    await app.evaluate(({ ipcMain }) => ipcMain.emit('test-release-link'))
    await expect.poll(() => app.evaluate(() => process.env.TEST_RELEASED_WATCHER)).toBe('yes')
    await expect(tabs).toHaveCount(2)
    await expect(page.locator('.mu-container > h1')).toContainText('Index')
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('A1 quick reference: plain click and the selected link toolbar both reveal the Chinese heading', async() => {
  const href = '#a1-路线长度与步行时间'
  const quickLinks = `**旅行速查**\u3000[路线索引](#索引) · [A1 路线判断](${href}) · [A2 沿途风景](#a2-沿途风景)`
  const doc = `${quickLinks}\n\n## A1 其他内容\n\n${filler}\n\n## A1 路线长度与步行时间\n\n${filler}\n\n## A2 沿途风景`
  const { app, page } = await launchWithMarkdown(doc, { suppressErrorDialog: true })
  try {
    const link = page.locator('span.mu-link').filter({ hasText: 'A1 路线判断' })
    const target = page.locator('.mu-container > h2').filter({ hasText: 'A1 路线长度与步行时间' })
    await expect(target).not.toBeInViewport()
    await link.click()
    await expect(target).toBeInViewport()
    await expect(page.locator('.mu-container > h2').first()).not.toBeInViewport()
    await page.keyboard.press(`${modifier}+ArrowLeft`)
    await expect(link).toBeInViewport()
    await link.evaluate(el => {
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
      if (!(text instanceof Text)) throw new Error('Missing quick reference text')
      const range = new Range()
      range.setStart(text, text.data.indexOf('判断'))
      range.setEnd(text, text.length)
      const selection = window.getSelection()
      if (!selection) throw new Error('No document selection')
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'ArrowRight' }))
    })
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('判断')
    await link.hover()
    const address = page.locator('.mu-link-tools-container .link-address')
    await expect(address).toHaveAttribute('title', href)
    await address.click()
    await expect(target).toBeInViewport()
    await expect(page.locator('.tabs-container > li')).toHaveCount(1)
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

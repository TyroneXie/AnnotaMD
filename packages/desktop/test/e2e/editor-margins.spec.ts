import { test, expect, type Page } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  clickMenuById,
  enterSourceMode,
  expectNoRendererErrors,
  launchWithMarkdown,
  sendIpcToRenderer,
  waitForEditor
} from './helpers'

const markdown = '# Responsive document\n\nThe document text should use the available editor width as the window grows.\n'

async function openAppearance(app: ElectronApplication) {
  const pending = app.waitForEvent('window')
  await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.items.flatMap(i => i.submenu?.items ?? [])
      .find(i => i.accelerator === (process.platform === 'darwin' ? 'Command+,' : 'Ctrl+,'))
    if (!item) throw new Error('Preferences command missing')
    item.click()
  })
  const settings = await pending
  await settings.locator('.pref-sidebar').getByText(/^(Appearance|外观)$/).click()
  await expect(settings.locator('.pref-theme')).toBeVisible()
  return settings
}

async function closeAppearance(app: ElectronApplication, settings: Page) {
  const id = Number(new URL(settings.url()).searchParams.get('wid'))
  await app.evaluate(({ BrowserWindow }, id) => new Promise<void>((resolve) => {
    const win = BrowserWindow.fromId(id)!
    win.once('closed', resolve)
    win.close()
  }), id)
}

const wysiwyg = '.editor-component .mu-container'
const source = '.source-code .CodeMirror'

const width = (page: Page) => page.locator(wysiwyg).evaluate(el => el.getBoundingClientRect().width)

async function resize(app: ElectronApplication, page: Page, size: number) {
  const id = Number(new URL(page.url()).searchParams.get('wid'))
  const contentWidth = await app.evaluate(({ BrowserWindow }, args) => {
    const win = BrowserWindow.fromId(args.id)!
    win.setSize(args.size, 950)
    return win.getContentBounds().width
  }, { id, size })
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(contentWidth)
}

async function expectMargins(page: Page, selector: string, padding: number) {
  await expect(async() => {
    const { paddings, left, right } = await page.locator(selector).evaluate(el => {
      const style = getComputedStyle(el)
      const column = el.getBoundingClientRect()
      const viewport = el.closest('.editor-component, .source-code')!.getBoundingClientRect()
      const paddingLeft = parseFloat(style.paddingLeft)
      const paddingRight = parseFloat(style.paddingRight)
      return {
        paddings: [paddingLeft, paddingRight],
        left: column.left + paddingLeft - viewport.left,
        right: viewport.right - column.right + paddingRight
      }
    })
    expect(paddings).toEqual([padding, padding])
    expect(Math.abs(left - right), `left and right margins: ${left}, ${right}`).toBeLessThan(1)
    expect(Math.min(left, right)).toBeGreaterThanOrEqual(padding - 0.5)
    expect(Math.max(left, right)).toBeLessThanOrEqual(padding + 10.5)
  }).toPass({ timeout: 5000 })
}

test('a single saved side-margin value controls the responsive document', async() => {
  test.setTimeout(90000)
  const document = process.env.ANNOTAMD_QA_DOCUMENT ? readFileSync(process.env.ANNOTAMD_QA_DOCUMENT, 'utf8') : markdown
  const { app, page } = await launchWithMarkdown(document, { suppressErrorDialog: true })
  try {
    if (process.env.ANNOTAMD_TEST_RENDERER_URL) {
      const url = new URL(process.env.ANNOTAMD_TEST_RENDERER_URL)
      const current = new URL(page.url())
      url.search = current.search
      url.hash = current.hash
      await page.goto(url.href)
      await page.waitForSelector('.editor-placeholder')
      await sendIpcToRenderer(app, 'annotamd::bootstrap-editor', {
        addBlankTab: false,
        markdownList: [document],
        lineEnding: 'lf',
        sideBarVisibility: true,
        tabBarVisibility: true,
        sourceCodeModeEnabled: false
      })
      await waitForEditor(page)
    }
    const tocToggle = page.locator('.sidebar-toc-toggle')
    if (!await tocToggle.isVisible()) await clickMenuById(app, 'sideBarMenuItem')
    if (await tocToggle.getAttribute('aria-pressed') !== 'true') await tocToggle.click()
    await expect(page.locator('.side-bar-toc')).toBeVisible()

    let settings = await openAppearance(app)
    const control = () => settings.locator('.pref-range-item').filter({ hasText: /Side margins|左右留白/ })
    const input = () => control().locator('input')
    await expect(input()).toBeEnabled()
    await expect(input()).toHaveValue('56')
    await expect(settings.getByText(/Fit document width to window|正文宽度随窗口变化/)).toHaveCount(0)
    await resize(app, page, 1100)
    const narrow = await width(page)
    await resize(app, page, 1650)
    await expect.poll(() => width(page)).toBeGreaterThan(narrow + 300)
    await expectMargins(page, wysiwyg, 56)
    await settings.bringToFront()
    await input().fill('24')
    await input().press('Tab')
    await expectMargins(page, wysiwyg, 24)
    await control().getByRole('button', { name: / -$/ }).click()
    await expect(input()).toHaveValue('20')
    await expectMargins(page, wysiwyg, 20)
    await input().fill('0')
    await input().press('Tab')
    await expectMargins(page, wysiwyg, 0)
    await closeAppearance(app, settings)
    settings = await openAppearance(app)
    await expect(input()).toHaveValue('0')
    await expect(control().getByRole('button', { name: / -$/ })).toBeDisabled()
    await settings.screenshot({ path: '/tmp/annotamd-margin-settings.png' })
    await closeAppearance(app, settings)

    const baseScale = await page.evaluate(() => devicePixelRatio)
    for (const factor of [0.875, 1.125, 1]) {
      await sendIpcToRenderer(app, 'annotamd::window-zoom', factor)
      await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(baseScale * factor)
      await expectMargins(page, wysiwyg, 0)
    }
    await page.screenshot({ path: '/tmp/annotamd-margin-document.png' })
    const commentToggle = page.locator('.editor-tabs .comment-pane-toggle')
    await commentToggle.click()
    await expect(page.locator('.annotamd-comment-pane')).toBeVisible()
    await expectMargins(page, wysiwyg, 0)
    await commentToggle.click()
    await enterSourceMode(page, app)
    await expectMargins(page, source, 0)
    await expectNoRendererErrors(app)
  } finally { await app.close() }
})

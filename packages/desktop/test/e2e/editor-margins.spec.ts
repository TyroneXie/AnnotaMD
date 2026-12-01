import { test, expect, type Page } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  clickMenuById,
  enterSourceMode,
  expectNoRendererErrors,
  launchWithMarkdown,
  sendIpcToRenderer,
  waitForEditor
} from './helpers'

const markdown = '# Responsive document\n\nThe document text should use the available editor width as the window grows.\n\n1. Numbered item\n2. Another item\n'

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
    const firstTab = page.locator('.tabs-container > li').first()
    await expect(firstTab).toBeVisible()
    const tabInset = await firstTab.evaluate(tab =>
      tab.getBoundingClientRect().left - tab.closest('.editor-tabs')!.getBoundingClientRect().left
    )
    expect(Math.abs(tabInset)).toBeLessThan(1)

    let settings = await openAppearance(app)
    const control = () => settings.locator('.pref-range-item').filter({ hasText: /Side margins|左右留白/ })
    const input = () => control().locator('input')
    await expect(input()).toBeEnabled()
    await expect(input()).toHaveValue('68')
    await expect(settings.getByText(/Fit document width to window|正文宽度随窗口变化/)).toHaveCount(0)
    await resize(app, page, 1100)
    const narrow = await width(page)
    await resize(app, page, 1650)
    await expect.poll(() => width(page)).toBeGreaterThan(narrow + 300)
    await expectMargins(page, wysiwyg, 68)
    await settings.bringToFront()
    await input().fill('96')
    await input().press('Tab')
    await expectMargins(page, wysiwyg, 96)
    await control().getByRole('button', { name: / -$/ }).click()
    await expect(input()).toHaveValue('92')
    await expectMargins(page, wysiwyg, 92)
    await input().fill('0')
    await input().press('Tab')
    await expect(input()).toHaveValue('68')
    await expectMargins(page, wysiwyg, 68)
    await closeAppearance(app, settings)
    settings = await openAppearance(app)
    await expect(input()).toHaveValue('68')
    await expect(control().getByRole('button', { name: / -$/ })).toBeDisabled()
    await input().fill('0')
    await input().press('Tab')
    await expect(input()).toHaveValue('68')
    if (!process.env.CI) await settings.screenshot({ path: '/tmp/annotamd-margin-settings.png' })
    await closeAppearance(app, settings)

    const baseScale = await page.evaluate(() => devicePixelRatio)
    for (const factor of [0.875, 1.125, 1]) {
      await sendIpcToRenderer(app, 'annotamd::window-zoom', factor)
      await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeCloseTo(baseScale * factor)
      await expectMargins(page, wysiwyg, 68)
    }
    if (!process.env.CI) await page.screenshot({ path: '/tmp/annotamd-margin-document.png' })
    const commentToggle = page.locator('.editor-tabs .comment-pane-toggle')
    await commentToggle.click()
    await expect(page.locator('.annotamd-comment-pane')).toBeVisible()
    await expectMargins(page, wysiwyg, 68)
    await commentToggle.click()
    await enterSourceMode(page, app)
    await expectMargins(page, source, 68)
    await expectNoRendererErrors(app)
  } finally { await app.close() }
})

test('keeps the editor block menu off the sidebar toolbar at the minimum margin', async({}, testInfo) => {
  const content = process.env.ANNOTAMD_QA_DOCUMENT ? readFileSync(process.env.ANNOTAMD_QA_DOCUMENT, 'utf8') : markdown
  const userDataDir = testInfo.outputPath('legacy-profile')
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(join(userDataDir, 'preferences.json'), JSON.stringify({ editorSidePadding: 0, fontSize: 17 }))
  const { app, page } = await launchWithMarkdown(content, { userDataDir, suppressErrorDialog: true })
  try {
    const toolbar = page.locator('.side-bar .left-column')
    if (!await toolbar.isVisible()) await clickMenuById(app, 'sideBarMenuItem')
    const activeToggle = toolbar.locator('[aria-pressed="true"]')
    if (await activeToggle.count()) await activeToggle.click()
    await expect(page.locator('.side-bar')).toHaveCSS('width', '48px')
    const editor = page.locator('.editor-component')
    await expectMargins(page, wysiwyg, 68)
    await expect(editor.locator('.mu-container')).toHaveCSS('font-size', '17px')

    const heading = editor.locator('h1.mu-atx-heading').first()
    const rail = (await toolbar.boundingBox())!
    const block = (await heading.boundingBox())!
    const editorBox = (await editor.boundingBox())!
    const railX = rail.x + rail.width - 4
    const blockY = block.y + block.height - 2
    expect(railX + 100).toBeGreaterThan(block.x)
    // The pointer is over the rail, aligned with the first heading. Wait for
    // the throttled hover handler and its opacity transition before asserting absence.
    await page.mouse.move(railX, blockY)
    const wrapper = page.locator('.mu-front-button-wrapper')
    const menu = page.locator('.mu-front-menu')
    await page.waitForTimeout(550)
    await expect(wrapper).toHaveCSS('opacity', '0')

    await page.mouse.move((editorBox.x + block.x) / 2, blockY)
    await expect(wrapper).toHaveCSS('opacity', '1')
    const gripDots = await wrapper.locator('.mu-block-grip i').evaluateAll(dots => {
      const origin = dots[0]?.getBoundingClientRect()
      return dots.map(dot => {
        const { x, y, width, height } = dot.getBoundingClientRect()
        return [x - origin!.x, y - origin!.y, width, height]
      })
    })
    expect(gripDots).toEqual([
      [0, 0, 2, 2], [5, 0, 2, 2],
      [0, 4, 2, 2], [5, 4, 2, 2],
      [0, 8, 2, 2], [5, 8, 2, 2]
    ])
    await wrapper.locator('button.heading').click({ timeout: 5000 })
    await expect(menu.locator('..')).toHaveCSS('opacity', '1')
    await page.keyboard.press('Escape')
    await expect(menu.locator('..')).toHaveCSS('opacity', '0')

    await heading.hover()
    await expect(wrapper).toHaveCSS('opacity', '1')
    await page.mouse.move(railX, blockY)
    await expect(wrapper).toHaveCSS('opacity', '0')

    const agentToggle = toolbar.locator('.sidebar-agent-toggle')
    await agentToggle.click()
    await expect(agentToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.side-bar .right-column')).toBeVisible()
    const numberedItem = editor.locator('ol.mu-order-list > li').first()
    await expect(heading.locator('.mu-section-collapse-indicator')).toHaveCount(1)
    for (const [target, kind, markerSpace] of [
      [heading, 'heading', 23],
      [numberedItem, 'order-list', 20]
    ] as const) {
      await target.hover({ timeout: 5000 })
      const button = wrapper.locator(`button.${kind}`)
      await expect(wrapper).toHaveCSS('opacity', '1')
      const editorBounds = (await editor.boundingBox())!
      const targetBounds = (await target.boundingBox())!
      const buttonBounds = (await button.boundingBox())!
      expect(buttonBounds.x).toBeGreaterThanOrEqual(editorBounds.x)
      expect(buttonBounds.x + buttonBounds.width).toBeLessThanOrEqual(targetBounds.x - markerSpace)
      expect(buttonBounds.width).toBe(40)
      expect(buttonBounds.height).toBe(20)
      expect(Math.abs(buttonBounds.y - targetBounds.y)).toBeLessThan(1)

      await button.click({ timeout: 5000 })
      await expect(menu.locator('..')).toHaveCSS('opacity', '1')
      expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(editorBounds.x)
      await page.keyboard.press('Escape')
      await expect(menu.locator('..')).toHaveCSS('opacity', '0')
    }
    await expectNoRendererErrors(app)
  } finally { await app.close() }
})

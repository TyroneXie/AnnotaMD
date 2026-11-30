import { expect, test, type Page } from '@playwright/test'
import { launchWithMarkdown, sendIpcToRenderer } from './helpers'

const longTableDocument = Array.from({ length: 24 }, (_, tableIndex) => {
  const rows = Array.from(
    { length: 18 },
    (_, rowIndex) => `| ${tableIndex}-${rowIndex} | value ${rowIndex} |`
  ).join('\n')
  return `## Table ${tableIndex}\n\n| Key | Value |\n| --- | --- |\n${rows}`
}).join('\n\n')

test('sticky table scrolling does not remeasure every table and header cell', async() => {
  const { app, page } = await launchWithMarkdown(longTableDocument)
  try {
    await expect(page.locator('figure.mu-table')).toHaveCount(24)
    const measurements = await page.evaluate(async() => {
      const root = document.querySelector<HTMLElement>('.editor-component')
      const figures = root?.querySelectorAll<HTMLElement>('figure.mu-table')
      const target = figures?.[12]
      if (!root || !target) throw new Error('long table fixture did not render')

      root.scrollTop = target.offsetTop + 80
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

      const original = Element.prototype.getBoundingClientRect
      let count = 0
      Element.prototype.getBoundingClientRect = function(): DOMRect {
        if (
          this.matches(
            '.editor-component, figure.mu-table, table.mu-table-inner, table.mu-table-inner tr, table.mu-table-inner td'
          )
        ) {
          count++
        }
        return original.call(this)
      }

      try {
        for (let index = 0; index < 12; index++) {
          root.scrollTop += 3
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        }
        return count
      } finally {
        Element.prototype.getBoundingClientRect = original
      }
    })

    expect(measurements).toBeLessThanOrEqual(60)
    process.stdout.write(`sticky-header layout reads=${measurements} for 12 scroll frames\n`)
    await expect(page.locator('.annotamd-sticky-table-header')).toBeVisible()
  } finally {
    await app.close()
  }
})

const longCodeDocument = Array.from({ length: 80 }, (_, index) => [
  '```',
  `Block ${index}: ` + 'A long line that wraps to the next visual row. '.repeat(7),
  'Second logical line.',
  '```'
].join('\n')).join('\n\n')

const scrollToCodeBlock = (page: Page, index: number): Promise<number> => page.evaluate(index => {
  const editor = document.querySelector<HTMLElement>('.editor-component')!
  const block = editor.querySelectorAll('.mu-code-block')[index]!
  editor.scrollTop += block.getBoundingClientRect().top - editor.getBoundingClientRect().top - 20
  return editor.scrollTop
}, index)

const readWrappedGutter = (page: Page, index: number) => page.evaluate(index => {
  const block = document.querySelectorAll('.mu-code-block')[index]!
  const content = block.querySelector('.mu-codeblock-content')!
  const gutter = block.querySelector('.mu-line-numbers-rows')!
  const number = gutter.children[1] as HTMLElement
  const range = document.createRange()
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  const first = walker.nextNode()!
  range.setStart(first, 0)
  range.collapse(true)
  const top = range.getBoundingClientRect().top
  let node: Node | null = first
  let offset = (content.textContent ?? '').indexOf('\n') + 1
  while (node && offset >= (node.textContent ?? '').length) {
    offset -= (node.textContent ?? '').length
    node = walker.nextNode()
  }
  if (!node) throw new Error('Second logical line did not render')
  range.setStart(node, offset)
  range.collapse(true)
  return {
    actual: Number.parseFloat(number.style.top),
    expected: range.getBoundingClientRect().top - top,
    visible: getComputedStyle(gutter).visibility === 'visible'
  }
}, index)

test('tab switches only position nearby code gutters and retain wrapped alignment', async() => {
  const { app, page } = await launchWithMarkdown(longCodeDocument)
  try {
    await page.evaluate(() => {
      window.electron.ipcRenderer.send('annotamd::set-user-preference', {
        codeBlockLineNumbers: true,
        wrapCodeBlocks: true
      })
    })
    await expect(page.locator('.mu-code-block')).toHaveCount(80)
    await expect(page.locator('.editor-component')).toHaveClass(/mu-code-wrap/)
    const center = 34
    const savedScroll = await scrollToCodeBlock(page, center)
    await expect.poll(async() => (await readWrappedGutter(page, center)).actual).toBeGreaterThan(25)

    await sendIpcToRenderer(app, 'annotamd::new-untitled-tab', true, 'Other tab')
    const firstTab = page.locator('.tabs-container li').first()
    await expect(page.locator('.tabs-container li')).toHaveCount(2)
    await expect(firstTab).not.toHaveClass(/active/)
    await firstTab.click()
    const editor = page.locator('.editor-component')
    await expect.poll(() => editor.evaluate(element => element.scrollTop)).toBe(savedScroll)

    const positioned = await page.locator('.mu-line-numbers-rows.is-positioned').count()
    expect(positioned).toBeGreaterThan(0)
    expect(positioned).toBeLessThan(15)
    const gutter = await readWrappedGutter(page, center)
    expect(gutter.visible).toBe(true)
    expect(Math.abs(gutter.actual - gutter.expected)).toBeLessThan(1.5)

    const nearEnd = 73
    await scrollToCodeBlock(page, nearEnd)
    await expect.poll(async() => (await readWrappedGutter(page, nearEnd)).actual).toBeGreaterThan(25)
    await page.setViewportSize({ width: 660, height: 640 })
    await scrollToCodeBlock(page, nearEnd)
    await expect.poll(async() => {
      const result = await readWrappedGutter(page, nearEnd)
      return Math.abs(result.actual - result.expected)
    }).toBeLessThan(1.5)
  } finally {
    await app.close()
  }
})

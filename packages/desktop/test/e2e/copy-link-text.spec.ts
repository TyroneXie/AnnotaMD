import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

// Link markers (`[`, `](href)`) render as zero-width spans. Selections therefore
// cover only the visible text, and copying used to emit either a stray `[https…`
// or the title text without its address.

const readClipboard = (app: Awaited<ReturnType<typeof launchWithMarkdown>>['app']) =>
  app.evaluate(({ clipboard }) => clipboard.readText())

test('copies a titled link as full Markdown, keeping the address', async() => {
  const label = 'Claude Code 缓存'
  const url = 'https://code.claude.com/docs'
  const markdown = `[${label}](${url})`
  const { app, page } = await launchWithMarkdown(`# T\n\n${markdown}\n`, { suppressErrorDialog: true })
  try {
    await page.evaluate((text) => {
      const root = document.querySelector('.editor-component') as HTMLElement | null
      if (!root) throw new Error('editor unavailable')
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let target: Text | null = null
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (node.data.includes(text)) { target = node; break }
      }
      if (!target) throw new Error('label not found')
      const start = target.data.indexOf(text)
      const range = document.createRange()
      range.setStart(target, start)
      range.setEnd(target, start + text.length)
      root.focus({ preventScroll: true })
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    }, label)
    await page.waitForTimeout(150)
    await page.keyboard.press('Meta+c')
    await page.waitForTimeout(200)

    expect(await readClipboard(app)).toBe(markdown)
  } finally {
    await app.close()
  }
})

test('copies a URL-labelled link as the bare URL', async() => {
  const url = 'https://code.claude.com/docs/zh-CN/prompt-caching'
  const markdown = `[${url}](${url})`
  const { app, page } = await launchWithMarkdown(`# T\n\n${markdown}\n`, { suppressErrorDialog: true })
  try {
    // Select from the block start — the anchor lands before the hidden `[`.
    await page.evaluate((href) => {
      const root = document.querySelector('.editor-component') as HTMLElement | null
      if (!root) throw new Error('editor unavailable')
      const content = Array.from(root.querySelectorAll('.mu-content')).find(
        element => (element.textContent ?? '').includes(href)
      ) as HTMLElement | undefined
      if (!content) throw new Error('block not found')
      const textNode = Array.from(content.querySelectorAll('a, span'))
        .map(element => element.firstChild)
        .find((node): node is Text => node instanceof Text && node.data.includes(href))
      if (!textNode) throw new Error('label text node not found')
      const range = document.createRange()
      range.setStart(content, 0)
      range.setEnd(textNode, textNode.data.length)
      root.focus({ preventScroll: true })
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    }, url)
    await page.waitForTimeout(150)
    await page.keyboard.press('Meta+c')
    await page.waitForTimeout(200)

    const copied = await readClipboard(app)
    expect(copied).toBe(url)
    expect(copied.startsWith('[')).toBe(false)
  } finally {
    await app.close()
  }
})

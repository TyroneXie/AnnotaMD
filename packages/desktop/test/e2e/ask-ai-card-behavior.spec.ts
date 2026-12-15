import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import type { AiSelectionRequest } from '../../src/shared/types/aiSelection'
import { launchWithMarkdown } from './helpers'

// The Ask AI card must be dismissed on purpose only. It is anchored to a
// selection the reader is still reading, so a stray click in the document (or
// typing) must not take the reply away — only the ✕ button (and Escape) close it.

const selectPhrase = async(page: Page, phrase: string, occurrence = 0) => {
  await page.evaluate(({ selectedPhrase, occurrence }) => {
    const root = document.querySelector('.editor-component') as HTMLElement | null
    if (!root) throw new Error('editor unavailable')
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const matches: Text[] = []
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.data.includes(selectedPhrase)) matches.push(node)
    }
    const textNode = matches[occurrence]
    if (!textNode) throw new Error('selection target unavailable')
    const start = textNode.data.indexOf(selectedPhrase)
    const range = document.createRange()
    range.setStart(textNode, start)
    range.setEnd(textNode, start + selectedPhrase.length)
    root.focus({ preventScroll: true })
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    root.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true, cancelable: true }))
  }, { selectedPhrase: phrase, occurrence })
  await page.waitForTimeout(150)
}

const stubSelectionRun = async(
  app: Awaited<ReturnType<typeof launchWithMarkdown>>['app'],
  reply = 'answer'
) => {
  await app.evaluate(({ ipcMain }, text) => {
    ipcMain.removeHandler('annotamd::ai::selection:run')
    ipcMain.handle('annotamd::ai::selection:run', (_event, request: AiSelectionRequest) => ({
      kind: 'answer',
      text: `${text}: ${request.instruction}`
    }))
  }, reply)
}

const openCard = async(page: Page, phrase: string, occurrence = 0) => {
  await selectPhrase(page, phrase, occurrence)
  await page.locator('.mu-format-picker li.annotamd_agent').click()
  await expect(page.locator('.agent-selection-prompt')).toBeVisible()
}

test('keeps the card open when the user clicks elsewhere in the document', async() => {
  const phrase = 'the old wording'
  const { app, page } = await launchWithMarkdown(`# Sticky\n\nFirst has ${phrase}.\n\nTail paragraph.\n`, {
    suppressErrorDialog: true
  })
  try {
    await stubSelectionRun(app)
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')
    const editorBox = await page.locator('.editor-component').boundingBox()
    if (!editorBox) throw new Error('editor box unavailable')

    await page.mouse.click(editorBox.x + 40, editorBox.y + editorBox.height - 40)
    await page.waitForTimeout(300)
    await expect(prompt).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('keeps the card open when the user types in the document', async() => {
  const phrase = 'the old wording'
  const { app, page } = await launchWithMarkdown(`# Keys\n\nFirst has ${phrase}.\n`, {
    suppressErrorDialog: true
  })
  try {
    await stubSelectionRun(app)
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')

    await page.evaluate(() => {
      const root = document.querySelector('.editor-component') as HTMLElement | null
      if (!root) throw new Error('editor unavailable')
      root.focus({ preventScroll: true })
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    await page.waitForTimeout(300)
    await expect(prompt).toHaveCount(1)
  } finally {
    await app.close()
  }
})

test('closes through its own close button', async() => {
  const phrase = 'the old wording'
  const { app, page } = await launchWithMarkdown(`# Close\n\nFirst has ${phrase}.\n`, {
    suppressErrorDialog: true
  })
  try {
    await stubSelectionRun(app)
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')
    await prompt.locator('.close-button').click()
    await expect(prompt).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('folds earlier replies and keeps them as context for follow-up questions', async() => {
  const phrase = 'the old wording'
  const { app, page } = await launchWithMarkdown(`# Follow up\n\nFirst has ${phrase}.\n`, {
    suppressErrorDialog: true
  })
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('annotamd::ai::selection:run')
      ipcMain.handle('annotamd::ai::selection:run', (_event, request: AiSelectionRequest) => {
        const reply = request.history?.length
          ? `remembered ${request.history.map(turn => turn.instruction).join(', ')}`
          : 'first answer'
        const details = request.history?.length === 2 ? '\n\nMore details.'.repeat(20) : ''
        return { kind: 'answer', text: reply + details }
      })
    })
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')
    const history = prompt.getByRole('button', { name: /Earlier replies|历史回复/ })
    const first = prompt.getByText('first answer', { exact: true })
    const second = prompt.getByText('remembered What is this?', { exact: true })

    await prompt.locator('textarea').fill('What is this?')
    await prompt.locator('textarea').press('Enter')
    await expect(first).toBeVisible()
    await expect(history).toHaveCount(0)

    await expect(prompt.locator('textarea')).toBeVisible()
    await prompt.locator('textarea').fill('And the second one?')
    await prompt.locator('textarea').press('Enter')
    await expect(second).toBeVisible()
    await expect(first).toBeHidden()
    await expect(history).toContainText('1')
    await expect(history).toHaveAttribute('aria-expanded', 'false')
    await history.click()
    await expect(history).toHaveAttribute('aria-expanded', 'true')
    await expect(first).toBeVisible()
    expect(await prompt.evaluate(card => card.scrollTop)).toBe(0)
    await history.press('Enter')
    await expect(first).toBeHidden()

    await history.click()
    await prompt.locator('textarea').fill('And the third?')
    await prompt.locator('textarea').press('Enter')
    await expect(prompt.getByText('remembered What is this?, And the second one?', { exact: true })).toBeVisible()
    await expect(history).toContainText('2')
    await expect(history).toHaveAttribute('aria-expanded', 'false')
    await expect(first).toBeHidden()
    await expect(second).toBeHidden()
    await expect(prompt.locator('.prompt-turn')).toHaveCount(1)

    await page.setViewportSize({ width: 900, height: 275 })
    await history.click()
    await expect(prompt.locator('.turn-question')).toHaveText(['And the third?', 'And the second one?', 'What is this?'])
    await expect(second).toBeInViewport({ ratio: 0.95 })
    expect(await prompt.evaluate(card => card.scrollTop)).toBeGreaterThan(0)
  } finally {
    await app.close()
  }
})

test('keeps the underlying block menu hidden while hovering the card', async() => {
  const phrase = 'the old wording'
  const paragraphs = Array.from({ length: 40 }, (_, index) => `Paragraph ${index} for block hover.`).join('\n\n')
  const { app, page } = await launchWithMarkdown(`# Hover\n\nFirst has ${phrase}.\n\n${paragraphs}\n`, {
    suppressErrorDialog: true
  })
  try {
    await stubSelectionRun(app)
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')
    await prompt.locator('textarea').fill('Explain this')
    await prompt.locator('textarea').press('Enter')
    await expect(prompt.locator('.result-text')).toHaveText('answer: Explain this')

    const points = await prompt.evaluate(card => {
      const rect = card.getBoundingClientRect()
      const coveredX = Math.round(rect.left + rect.width / 2)
      const exposedX = Math.round(rect.right + 12)
      const paragraphs = [...document.querySelectorAll('.editor-component p.mu-paragraph')]
      const hits = (x: number, y: number) => document.elementsFromPoint(x, y)
      for (const block of paragraphs) {
        const y = Math.round(block.getBoundingClientRect().top + 4)
        const covered = hits(coveredX, y)
        const exposed = hits(exposedX, y)
        if (card.contains(covered[0]) && covered.includes(block) && exposed.includes(block)) {
          return { coveredX, exposedX, y }
        }
      }
      throw new Error('Could not locate a document block partially covered by the card')
    })

    const blockMenu = page.locator('.mu-front-button-wrapper')
    await page.mouse.move(points.exposedX, points.y)
    await expect(blockMenu).toHaveCSS('opacity', '1')
    await page.mouse.move(points.coveredX, points.y)
    await expect(blockMenu).toHaveCSS('opacity', '0')
    await page.mouse.move(points.exposedX, points.y)
    await expect(blockMenu).toHaveCSS('opacity', '1')
  } finally {
    await app.close()
  }
})

test('keeps at most one Ask AI card on the page', async() => {
  const phrase = 'the old wording'
  const { app, page } = await launchWithMarkdown(
    `# Single\n\nFirst has ${phrase}.\n\nSecond has ${phrase}.\n`,
    { suppressErrorDialog: true }
  )
  try {
    await stubSelectionRun(app)
    await openCard(page, phrase, 0)
    await expect(page.locator('.agent-selection-prompt')).toHaveCount(1)
    await openCard(page, phrase, 1)
    await expect(page.locator('.agent-selection-prompt')).toHaveCount(1)
  } finally {
    await app.close()
  }
})
test('follows the selection while scrolling and parks at the edge', async() => {
  const phrase = 'the old wording'
  const filler = Array.from({ length: 80 }, (_, index) => `Paragraph ${index} filler text.`).join('\n\n')
  const { app, page } = await launchWithMarkdown(
    `# Scroll\n\nFirst has ${phrase}.\n\n${filler}\n`,
    { suppressErrorDialog: true }
  )
  try {
    await stubSelectionRun(app)
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')
    await expect(prompt).toHaveCount(1)

    // Scroll the selected text out of view: the card must stay on screen, parked
    // at the viewport edge instead of hiding itself.
    await page.evaluate(() => {
      const editor = document.querySelector('.editor-component') as HTMLElement | null
      if (editor) editor.scrollTop = 4000
    })
    await page.waitForTimeout(400)
    await expect(prompt).toHaveCount(1)
    await expect(prompt).toBeVisible()

    const box = await prompt.boundingBox()
    const viewportHeight = await page.evaluate(() => window.innerHeight)
    expect(box).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewportHeight + 1)

    // Scrolling back brings the card along with the selection.
    await page.evaluate(() => {
      const editor = document.querySelector('.editor-component') as HTMLElement | null
      if (editor) editor.scrollTop = 0
    })
    await page.waitForTimeout(400)
    await expect(prompt).toHaveCount(1)
    await expect(prompt).toBeVisible()
  } finally {
    await app.close()
  }
})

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

test('keeps earlier turns as context for a follow-up question', async() => {
  const phrase = 'the old wording'
  const { app, page } = await launchWithMarkdown(`# Follow up\n\nFirst has ${phrase}.\n`, {
    suppressErrorDialog: true
  })
  try {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('annotamd::ai::selection:run')
      ipcMain.handle('annotamd::ai::selection:run', (_event, request: AiSelectionRequest) => ({
        kind: 'answer',
        text: request.history?.length
          ? `remembered ${request.history.length}: ${request.history[0].instruction}`
          : 'first answer'
      }))
    })
    await openCard(page, phrase)
    const prompt = page.locator('.agent-selection-prompt')

    await prompt.locator('textarea').fill('What is this?')
    await prompt.locator('textarea').press('Enter')
    await expect(prompt.locator('.prompt-turn')).toHaveCount(1)
    await expect(prompt.locator('.result-text').first()).toHaveText('first answer')

    // The input stays available: the card is a conversation, not a one-shot.
    await expect(prompt.locator('textarea')).toBeVisible()
    await prompt.locator('textarea').fill('And the second one?')
    await prompt.locator('textarea').press('Enter')
    await expect(prompt.locator('.prompt-turn')).toHaveCount(2)
    await expect(prompt.locator('.prompt-turn').last()).toContainText('remembered 1: What is this?')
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

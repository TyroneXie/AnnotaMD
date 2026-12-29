import fs from 'node:fs'
import { expect, test } from '@playwright/test'
import {
  launchWithMarkdown,
  placeCaretInEditor,
  sendIpcToRenderer,
  setSourceMarkdown,
  waitForMenuReady
} from './helpers'

const readFile = (path: string) => fs.readFileSync(path, 'utf8')

test('WYSIWYG and source mode save automatically by default', async() => {
  const { app, page, filePath } = await launchWithMarkdown('start\n')
  await waitForMenuReady(app)

  await placeCaretInEditor(page)
  await page.keyboard.type(' WYSIWYG_SAVE', { delay: 0 })
  await expect.poll(() => readFile(filePath), { timeout: 10000 }).toContain('WYSIWYG_SAVE')

  const afterWysiwyg = readFile(filePath)
  await setSourceMarkdown(page, app, `${afterWysiwyg.trimEnd()}\nSOURCE_SAVE\n`)
  await expect.poll(() => readFile(filePath), { timeout: 10000 }).toContain('SOURCE_SAVE')

  await app.close()
})

test('an external writer immediately after a save is visible without a second change', async() => {
  const { app, page, filePath } = await launchWithMarkdown('before\n')
  try {
    await placeCaretInEditor(page)
    await page.keyboard.type('from editor')
    await expect.poll(() => readFile(filePath), { intervals: [20] }).toContain('from editor')
    await expect(page.locator('.editor-tabs li.unsaved')).toHaveCount(0)
    fs.writeFileSync(filePath, 'external writer\n')
    await expect(page.locator('.editor-component')).toContainText('external writer', { timeout: 6000 })
    await expect(page.locator('.editor-tabs li.unsaved')).toHaveCount(0)
    expect(readFile(filePath)).toBe('external writer\n')
  } finally {
    await app.close()
  }
})

test('compares a concurrent disk change without writing a dirty buffer over it', async() => {
  const { app, page, filePath } = await launchWithMarkdown('initial text\n')
  try {
    await placeCaretInEditor(page)
    await page.keyboard.type('LOCAL')
    await expect(page.locator('.editor-tabs li.unsaved')).toHaveCount(1)
    fs.writeFileSync(filePath, 'EXTERNAL\n')
    const banner = page.locator('.editor-notifications')
    await banner.locator('summary').click()
    await expect(banner.locator('pre')).toContainText('EXTERNAL')
    await expect(banner.locator('pre')).toContainText('LOCAL')
    await page.waitForTimeout(1350)
    expect(readFile(filePath)).toBe('EXTERNAL\n')
    await expect(page.locator('.editor-component')).toContainText('LOCAL')
    await banner.locator('.inline-button').first().click()
    await expect(page.locator('.editor-component')).toContainText('EXTERNAL')
    await expect(banner).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('cancelling the save dialog keeps the unsaved window available for a successful retry', async() => {
  const { app, page, filePath } = await launchWithMarkdown('original\n')
  try {
    await sendIpcToRenderer(app, 'annotamd::user-preference', { startUpAction: 'blank', autoSave: false })
    await sendIpcToRenderer(app, 'annotamd::new-untitled-tab', true, 'draft')
    await expect(page.locator('.editor-component')).toContainText('draft')
    await placeCaretInEditor(page)
    await page.keyboard.insertText('PENDING')
    await expect(page.locator('.editor-tabs li.active')).toHaveClass(/unsaved/)
    await app.evaluate(async({ BrowserWindow, dialog, ipcMain }) => {
      dialog.showMessageBox = async() => ({ response: 0, checkboxChecked: false })
      dialog.showSaveDialog = async() => ({ canceled: true, filePath: '' })
      await new Promise<void>(resolve => {
        ipcMain.once('annotamd::window-close-cancelled', () => resolve())
        BrowserWindow.getAllWindows()[0].close()
      })
    })
    await expect(page.locator('.editor-component')).toContainText('PENDING')
    const target = filePath + '.retry.md'
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async() => ({ canceled: false, filePath })
    }, target)
    await sendIpcToRenderer(app, 'annotamd::editor-ask-file-save')
    await expect.poll(() => fs.existsSync(target) && readFile(target)).toContain('PENDING')
    await expect(page.locator('.editor-tabs li.unsaved')).toHaveCount(0)
    expect(readFile(filePath)).toBe('original\n')
  } finally {
    await app.close()
  }
})

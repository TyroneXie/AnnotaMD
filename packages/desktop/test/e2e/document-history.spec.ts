import fs from 'node:fs'
import { expect, test } from '@playwright/test'
import {
  clickMenuById, enterSourceMode, launchWithMarkdown, placeCaretInEditor, sendIpcToRenderer
} from './helpers'

test('restores one change, preserves a backup and supports undo in the visual editor', async() => {
  const original = 'Original\n\nKeep\n\nEnd\n'
  const updated = 'Current\n\nKeep\n\nNew end\n'
  const { app, page, filePath } = await launchWithMarkdown(original)
  try {
    fs.writeFileSync(filePath, updated)
    const editor = page.locator('.editor-component')
    await expect(editor).toContainText('Current')
    await clickMenuById(app, 'documentHistory')
    const dialog = page.locator('.document-history')
    await expect(dialog.locator('article')).toHaveCount(2)
    await expect(dialog.locator('.plus').first()).toContainText('Current')
    await expect(dialog.locator('.minus').first()).toContainText('Original')
    const backgrounds = await dialog.locator('article').first().locator('.history-text')
      .evaluateAll(lines => lines.map(line => getComputedStyle(line).backgroundColor))
    expect(new Set(backgrounds).size).toBe(2)
    await dialog.locator('.restore-part').first().click()
    await expect(dialog).not.toBeVisible()
    await expect(editor).toContainText('Original')
    await expect(editor).toContainText('New end')
    await expect.poll(() => fs.readFileSync(filePath, 'utf8')).toBe('Original\n\nKeep\n\nNew end\n')
    await clickMenuById(app, 'documentHistory')
    await dialog.locator('nav button').last().click()
    await expect(dialog.locator('.preview')).toHaveText(updated)
    await page.keyboard.press('Escape')
    await placeCaretInEditor(page)
    await app.evaluate(({ Menu, BrowserWindow }) => {
      const accelerator = process.platform === 'darwin' ? 'Command+Z' : 'Ctrl+Z'
      const undo = Menu.getApplicationMenu()?.items.flatMap(item => item.submenu?.items ?? [])
        .find(item => item.accelerator === accelerator)
      if (!undo) throw new Error('Undo missing')
      const win = BrowserWindow.getAllWindows()[0]
      undo.click(undefined, win, win?.webContents)
    })
    await expect(editor).toContainText('Current')
    await expect.poll(() => fs.readFileSync(filePath, 'utf8')).toBe(updated)
  } finally {
    await app.close()
  }
})

test('records autosave, takes an explicit snapshot and restores the full version in source mode', async() => {
  const { app, page, filePath } = await launchWithMarkdown('Original\n')
  try {
    await placeCaretInEditor(page)
    await page.keyboard.type('changed')
    await expect.poll(() => fs.readFileSync(filePath, 'utf8')).toContain('changed')
    await enterSourceMode(page, app)
    await clickMenuById(app, 'documentHistory')
    const dialog = page.locator('.document-history')
    await expect(dialog.locator('.minus')).toContainText('Original')
    await dialog.locator('.snapshot').click()
    await expect(dialog.locator('.version')).toHaveCount(2)
    await dialog.locator('.version').last().click()
    await dialog.locator('.restore-all').click()
    await expect(dialog).not.toBeVisible()
    await expect.poll(() => fs.readFileSync(filePath, 'utf8')).toBe('Original\n')
  } finally {
    await app.close()
  }
})

test('refuses stale restores when the external file changes during preview', async() => {
  const { app, page, filePath } = await launchWithMarkdown('First\n')
  try {
    const editor = page.locator('.editor-component')
    fs.writeFileSync(filePath, 'Second\n')
    await expect(editor).toContainText('Second')
    await clickMenuById(app, 'documentHistory')
    const dialog = page.locator('.document-history')
    await expect(dialog.locator('.minus')).toContainText('First')
    fs.writeFileSync(filePath, 'Third\n')
    await expect(editor).toContainText('Third')
    await dialog.locator('.restore-all').click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    expect(fs.readFileSync(filePath, 'utf8')).toBe('Third\n')
    await page.keyboard.press('Escape')
    await sendIpcToRenderer(app, 'annotamd::new-untitled-tab', true, 'untitled')
    await expect(editor).toContainText('untitled')
    await clickMenuById(app, 'documentHistory')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.snapshot')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async() => ({ response: 1, checkboxChecked: false })
    })
  } finally {
    await app.close()
  }
})

test('allows opting out, remembers storage settings and captures a manual save with autosave off', async() => {
  const { app, page, filePath } = await launchWithMarkdown('baseline\n')
  try {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async() => ({ response: 1, checkboxChecked: false })
    })
    await sendIpcToRenderer(app, 'annotamd::user-preference', { startUpAction: 'blank', autoSave: false })
    const dialog = page.locator('.document-history')
    await clickMenuById(app, 'documentHistory')
    await expect(dialog.locator('form')).toHaveCount(0)
    const opened = app.waitForEvent('window')
    await dialog.locator('.settings').click()
    const prefs = await opened
    const history = prefs.locator('.pref-general #document-history')
    await expect(history.locator('.el-switch')).toBeInViewport()
    const days = history.getByRole('spinbutton').first()
    await days.fill('14')
    await days.blur()
    await history.locator('.el-switch').click()
    await expect(dialog.locator('.snapshot')).toBeDisabled()
    expect(await page.evaluate(() => window.electron.ipcRenderer.invoke('annotamd::history:settings')))
      .toEqual({ enabled: false, days: 30, mib: 256 })
    await history.locator('.apply-limits').click()
    await expect(history.locator('.apply-limits')).toBeDisabled()
    await prefs.reload()
    await expect(days).toHaveValue('14')
    await expect(history.locator('.el-switch input')).not.toBeChecked()
    await prefs.locator('.pref-sidebar .item').nth(1).click()
    await expect(history).toHaveCount(0)
    await dialog.locator('.settings').click()
    await expect(history.locator('.el-switch')).toBeInViewport()
    expect(app.windows()).toHaveLength(2)
    await prefs.locator('.pref-setting').evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(history.locator('.el-switch')).not.toBeInViewport()
    await dialog.locator('.settings').click()
    await expect(history.locator('.el-switch')).toBeInViewport()
    await history.locator('.el-switch').click()
    await expect(dialog.locator('.snapshot')).toBeEnabled()
    await prefs.close()
    await page.keyboard.press('Escape')
    await placeCaretInEditor(page)
    await page.keyboard.type('edit')
    await sendIpcToRenderer(app, 'annotamd::editor-ask-file-save')
    await expect.poll(() => fs.readFileSync(filePath, 'utf8')).toContain('edit')
    await clickMenuById(app, 'documentHistory')
    await expect(dialog.locator('.minus')).toContainText('baseline')
    await dialog.locator('.restore-all').click()
    await expect(dialog).not.toBeVisible()
    await expect(page.locator('.editor-tabs li.unsaved')).toHaveCount(1)
    await sendIpcToRenderer(app, 'annotamd::editor-ask-file-save')
    await expect.poll(() => fs.readFileSync(filePath, 'utf8')).toBe('baseline\n')
  } finally {
    await app.close()
  }
})

test('preserves the exact order of thousands of source lines when restoring and undoing', async() => {
  const original = Array.from({ length: 2400 }, (_, i) => 'line-' + i + '\n').join('')
  const current = 'edited\n' + original
  const { app, page, filePath } = await launchWithMarkdown(original)
  try {
    await enterSourceMode(page, app)
    await clickMenuById(app, 'documentHistory')
    const dialog = page.locator('.document-history')
    await dialog.locator('.snapshot').click()
    await expect(dialog.locator('.version')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      const cm = document.querySelector('.source-code .CodeMirror') as Element & {
        CodeMirror: { replaceRange(text: string, position: { line: number; ch: number }): void }
      }
      cm.CodeMirror.replaceRange('edited\n', { line: 0, ch: 0 })
    })
    await expect.poll(() => fs.readFileSync(filePath, 'utf8') === current).toBe(true)
    await clickMenuById(app, 'documentHistory')
    await expect(dialog.locator('.plus')).toContainText('edited')
    await dialog.locator('.restore-all').click()
    await expect.poll(() => fs.readFileSync(filePath, 'utf8') === original).toBe(true)
    await sendIpcToRenderer(app, 'annotamd::editor-edit-action', 'undo')
    await expect.poll(() => fs.readFileSync(filePath, 'utf8') === current).toBe(true)
  } finally {
    await app.close()
  }
})

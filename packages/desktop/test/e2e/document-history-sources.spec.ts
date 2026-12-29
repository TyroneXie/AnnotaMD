import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { clickMenuById, launchElectron, waitForEditor, waitForMenuReady } from './helpers'

test('reopens an externally edited file and keeps the last observed text, without inventing intermediate versions', async() => {
  const dir = mkdtempSync(join(tmpdir(), 'history-reopen-'))
  const file = join(dir, 'note.md')
  const userDataDir = join(dir, 'profile')
  try {
    writeFileSync(file, 'First\n')
    const original = await launchElectron([file], { userDataDir })
    try {
      await waitForEditor(original.page)
      await expect(original.page.locator('.editor-component')).toContainText('First')
    } finally { await original.app.close() }
    writeFileSync(file, 'Middle\n')
    writeFileSync(file, 'Latest\n')
    const { app, page } = await launchElectron([file], { userDataDir })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await expect(page.locator('.editor-component')).toContainText('Latest')
      await clickMenuById(app, 'documentHistory')
      const panel = page.locator('.document-history')
      await expect(panel.locator('.version')).toHaveCount(1)
      await expect(panel.locator('.minus')).toContainText('−First')
      await expect(panel.locator('.plus')).toContainText('+Latest')
      await panel.locator('.restore-all').click()
      await expect.poll(() => readFileSync(file, 'utf8')).toBe('First\n')
    } finally { await app.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('tracks a closed sibling through the chosen folder and combines local history with Git in the editor', async() => {
  const dir = mkdtempSync(join(tmpdir(), 'history-folder-'))
  const repo = join(dir, 'docs')
  mkdirSync(repo)
  const start = join(repo, 'start.md')
  const file = join(repo, '方案.md')
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
  const first = 'Initial\n\nKeep\n\nOld ending\n'
  const second = 'Revision\n\nKeep\n\nOld ending\n'
  try {
    writeFileSync(start, 'Start\n')
    writeFileSync(file, first)
    git('init', '-q')
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'First draft')
    const head = git('rev-parse', 'HEAD')
    writeFileSync(file, second)
    const { app, page } = await launchElectron([start], { userDataDir: join(dir, 'profile') })
    try {
      await waitForEditor(page)
      await waitForMenuReady(app)
      await app.evaluate(({ dialog }, chosen) => {
        dialog.showOpenDialog = async() => ({ canceled: false, filePaths: [chosen] })
      }, repo)
      const panel = page.locator('.document-history')
      const opened = app.waitForEvent('window')
      await page.evaluate(() => window.electron.ipcRenderer.send('annotamd::open-setting-window', 'general'))
      const settings = await opened
      const history = settings.locator('.pref-general #document-history')
      await history.locator('.add-folder').click()
      await expect(history.locator('.folder .watching')).toHaveCount(1)
      await settings.close()
      writeFileSync(file, 'Current\n\nKeep\n\nNew ending\n')
      await expect.poll(() => page.evaluate(async path => {
        const data = await window.electron.ipcRenderer.invoke('annotamd::history:list', path)
        return data.versions.map(v => v.reason)
      }, file)).toEqual(['folder'])
      await page.evaluate(path => window.electron.ipcRenderer.send('annotamd::open-file', path, {}), file)
      await expect(page.locator('.editor-component')).toContainText('Current')
      await clickMenuById(app, 'documentHistory')
      await expect(panel.locator('.version')).toHaveCount(2)
      await expect(panel.locator('.minus').first()).toContainText('Revision')
      await panel.locator('.version').filter({ hasText: 'First draft' }).click()
      await expect(panel.locator('.minus').first()).toContainText('Initial')
      await expect(panel.locator('.plus').first()).toContainText('Current')
      await panel.locator('.restore-part').first().click()
      await expect.poll(() => readFileSync(file, 'utf8')).toBe('Initial\n\nKeep\n\nNew ending\n')
      expect(git('rev-parse', 'HEAD')).toBe(head)
      expect(git('diff', '--cached')).toBe('')
      await clickMenuById(app, 'documentHistory')
      const reopened = app.waitForEvent('window')
      await panel.locator('.settings').click()
      const folderSettings = (await reopened).locator('.pref-general #document-history')
      await folderSettings.locator('.folder button').click()
      await expect(folderSettings.locator('.folder')).toHaveCount(0)
    } finally { await app.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

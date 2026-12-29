import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import log from 'electron-log'
import { join } from 'node:path'
import { assertFileAccess, canonicalPath } from '../security/fileAccess'
import { VersionStore } from './VersionStore'
import type { SnapshotReason, HistoryLimits } from '@shared/types/documentHistory'
import { FolderHistory } from './FolderHistory'
import { gitVersions, readGitVersion } from './GitHistory'

let folders: FolderHistory | undefined
let store: VersionStore | undefined
function history(): VersionStore {
  if (!store) {
    store = new VersionStore(join(app.getPath('userData'), 'document-history.sqlite'))
    folders = new FolderHistory(store)
    app.once('will-quit', () => {
      folders?.close()
      store?.close()
    })
  }
  return store
}

// A failed automatic snapshot must never prevent the original save or Agent run.
export function recordVersion(path: string, markdown: string, reason: SnapshotReason): void {
  try {
    history().snapshot(canonicalPath(path), markdown, reason)
  } catch {
    log.warn('Could not record local document history')
  }
}

export function observeDisk(path: string, markdown: string, source: 'saved' | 'reopened' | 'external'): void {
  try {
    history().observe(canonicalPath(path), markdown, source)
  } catch {
    log.warn('Could not update the local disk copy')
  }
}

export function moveVersions(from: string, to: string): void {
  try {
    history().move(from, canonicalPath(to))
  } catch {
    log.warn('Could not move local document history')
  }
}

export function registerHistoryHandlers(): void {
  void app.whenReady().then(() => {
    history()
    folders?.sync()
  }).catch(() => log.warn('Could not start local document history'))

  ipcMain.handle('annotamd::history:settings', () => history().settings)
  ipcMain.handle('annotamd::history:folders', () => folders?.list() ?? [])
  ipcMain.handle('annotamd::history:add-folder', async(event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new Error('Missing editor window')
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    if (!result.canceled && result.filePaths[0] && history().enabled) {
      history().watchFolder(canonicalPath(result.filePaths[0]))
      folders?.sync()
    }
    return folders?.list() ?? []
  })
  ipcMain.handle('annotamd::history:remove-folder', (_event, path: string) => {
    history().unwatchFolder(path)
    folders?.sync()
    return folders?.list() ?? []
  })
  ipcMain.handle('annotamd::history:git', (event, path: string, offset: number) =>
    gitVersions(assertFileAccess(event.sender, path), offset))
  ipcMain.handle('annotamd::history:list', (event, path: string) =>
    history().list(assertFileAccess(event.sender, path)))
  ipcMain.handle('annotamd::history:read', (event, path: string, id: number | string) => {
    const file = assertFileAccess(event.sender, path)
    return typeof id === 'string' ? readGitVersion(file, id) : history().read(file, id)
  })
  ipcMain.handle('annotamd::history:snapshot', (event, path: string, markdown: string, reason: SnapshotReason) => {
    if (!['manual', 'external', 'restore'].includes(reason) || typeof markdown !== 'string') {
      throw new Error('Invalid document version')
    }
    return history().snapshot(assertFileAccess(event.sender, path, true), markdown, reason)
  })
  ipcMain.handle('annotamd::history:configure', (_event, limits: HistoryLimits) => {
    history().configure(limits)
    folders?.sync()
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('annotamd::history:changed', history().settings)
    }
  })
}

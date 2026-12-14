import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainEvent } from 'electron'
import type { SendArgs } from '@shared/types/ipc'
import { lineLocation, parseMarkdownLink } from '@shared/markdownLink'
import { isDangerousExecutableFile, isMarkdownFile, stripLineSuffix } from 'common/filesystem/paths'
import { URL_REG } from './config'
import { normalizeAndResolvePath } from './filesystem'
import { t } from './i18n'

type FormatLinkPayload = SendArgs<'annotamd::format-link-click'>[0]

const latestRequest = new WeakMap<Electron.WebContents, FormatLinkPayload>()

export async function openMarkdownLink(e: Pick<IpcMainEvent, 'sender'>, payload: FormatLinkPayload): Promise<void> {
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!win || typeof payload?.data?.href !== 'string' || typeof payload.dirname !== 'string') return
  const { data, dirname, requestId } = payload
  latestRequest.set(e.sender, payload)
  const current = () => !win.isDestroyed() && latestRequest.get(e.sender) === payload
  const notify = (key: string, type = 'error') => {
    if (current() && !e.sender.isDestroyed()) {
      const title = t(`store.editor.${key}`)
      e.sender.send('annotamd::show-notification', { title, type })
    }
  }
  const link = parseMarkdownLink(data.href)
  try {
    if (link.kind === 'external') {
      if (URL_REG.test(link.url)) await shell.openExternal(link.url)
      else notify('linkInvalid')
      return
    }
    if (link.kind !== 'local' || !link.pathname || (!dirname && !path.isAbsolute(link.pathname))) {
      notify('linkInvalid')
      return
    }
    const target = path.resolve(dirname, link.pathname)
    const pathname = stripLineSuffix(target)
    let location = link.location
    if (pathname !== target) {
      const [line, column, extra] = target.slice(pathname.length + 1).split(':')
      const suffix = lineLocation(line, line, column)
      if (location || extra || !suffix) {
        notify('linkInvalid')
        return
      }
      location = suffix
    }
    const info = await stat(pathname)
    const resolved = await realpath(pathname)
    if (!current()) return
    if (info.isFile() && isMarkdownFile(resolved)) {
      const navigation = typeof requestId === 'string' ? { requestId, location } : undefined
      ipcMain.emit('app-open-file-by-id', win.id, normalizeAndResolvePath(pathname), navigation)
      return
    }
    if (isDangerousExecutableFile(pathname) || isDangerousExecutableFile(resolved)) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: [t('dialog.cancel'), t('dialog.openAnyway')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: t('dialog.unsafeFileTitle'),
        message: t('dialog.unsafeFileMessage'),
        detail: t('dialog.unsafeFileDetail', { name: path.basename(pathname) })
      })
      if (response !== 1 || !current()) return
    }
    if (await shell.openPath(pathname)) notify('linkAccess')
    else if (location) notify('linkExternalPosition', 'warning')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    notify(code === 'ENOENT' || code === 'ENOTDIR' ? 'linkMissing' : 'linkAccess')
  }
}

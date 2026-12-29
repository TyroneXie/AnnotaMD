import { vi, test, expect } from 'vitest'
const { ipc, send } = vi.hoisted(() => ({ ipc: { on: vi.fn(), emit: vi.fn() }, send: vi.fn() }))
vi.mock('electron', () => ({
  ipcMain: ipc,
  BrowserWindow: { fromWebContents: () => ({ id: 91, webContents: { send } }) },
  dialog: {
    showMessageBox: async() => ({ response: 0 }),
    showSaveDialog: async() => ({ canceled: true })
  }
}))
vi.mock('electron-log', () => ({ default: { error: vi.fn() } }))
vi.mock('main_renderer/markdownLink', () => ({ openMarkdownLink: vi.fn() }))
vi.mock('main_renderer/security/fileAccess', () => ({
  assertFileAccess: (_: unknown, p: string) => p
}))
vi.mock('main_renderer/menu/actions/annotamd', () => ({}))
vi.mock('main_renderer/menu/actions/view', () => ({}))
vi.mock('main_renderer/commands', () => ({}))
vi.mock('main_renderer/config', () => ({}))
vi.mock('main_renderer/filesystem', () => ({}))
vi.mock('main_renderer/filesystem/markdown', () => ({
  writeMarkdownFile: async() => {
    throw Error('disk full')
  }
}))
vi.mock('main_renderer/utils', () => ({
  getPath: () => '/tmp',
  getRecommendTitleFromMarkdownString: () => ''
}))
vi.mock('main_renderer/utils/pandoc', () => ({}))
vi.mock('main_renderer/i18n', () => ({ t: (x: string) => x }))
vi.mock('main_renderer/ai', () => ({}))
import 'main_renderer/menu/actions/file'
test.each(['', '/tmp/mock.md'])('save then canceled or failed: %s', async(pathname) => {
  ipc.emit.mockClear()
  send.mockClear()
  const handler = ipc.on.mock.calls.find(([k]) => k === 'annotamd::close-window-confirm')?.[1]
  await handler({ sender: {} }, [
    { id: 'x', filename: 'note', pathname, markdown: 'abc', options: {} }
  ])
  expect(ipc.emit).not.toHaveBeenCalledWith('window-close-by-id', 91)
  expect(ipc.emit).toHaveBeenCalledWith('annotamd::window-close-cancelled', 91)
})

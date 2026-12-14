// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { dialog, ipcMain, shell } from 'electron'
import { openMarkdownLink } from '../../../src/main/markdownLink'

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => ({ id: 42, isDestroyed: () => false }) },
  ipcMain: { emit: vi.fn() },
  dialog: { showMessageBox: vi.fn(async() => ({ response: 0 })) },
  shell: { openPath: vi.fn(async() => ''), openExternal: vi.fn() }
}))
vi.mock('../../../src/main/i18n', () => ({ t: (key: string) => key }))

const send = vi.fn()
const sender = { send, isDestroyed: () => false } as unknown as Electron.WebContents
let dirname: string
let target: string
const click = (href: string, requestId = 'current') =>
  openMarkdownLink({ sender }, { data: { href }, dirname, requestId })

describe('main process Markdown links with real files', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dirname = mkdtempSync(path.join(tmpdir(), 'source%20-'))
    target = path.join(dirname, '中文 #1.md')
    writeFileSync(target, '# 标题')
  })
  afterEach(() => rmSync(dirname, { recursive: true, force: true }))

  it('only stats the filename and preserves the unencoded source directory', async() => {
    await click('中文%20%231.md?view=1#标题')
    expect(ipcMain.emit).toHaveBeenCalledWith('app-open-file-by-id', 42, target, {
      requestId: 'current', location: { fragment: '标题' }
    })
    expect(shell.openPath).not.toHaveBeenCalled()
  })
  it('handles file URLs and suffixes without losing line information', async() => {
    await click(`${pathToFileURL(target).href}:123:4`)
    expect(ipcMain.emit).toHaveBeenCalledWith('app-open-file-by-id', 42, target, {
      requestId: 'current', location: { line: 123, endLine: 123, column: 4 }
    })
  })
  it('keeps only the last concurrent request', async() => {
    await Promise.all([click('中文%20%231.md#old', 'old'), click('中文%20%231.md#new')])
    expect(ipcMain.emit).toHaveBeenCalledTimes(1)
    expect(ipcMain.emit).toHaveBeenCalledWith('app-open-file-by-id', 42, target, {
      requestId: 'current', location: { fragment: 'new' }
    })
  })
  it('reports missing files, malformed locations and access failures separately', async() => {
    await click('missing.md#标题')
    await click('中文%20%231.md#L0')
    writeFileSync(path.join(dirname, 'x.pdf'), 'test')
    vi.mocked(shell.openPath).mockResolvedValueOnce('access denied')
    await click('x.pdf')
    expect(send.mock.calls.map(([, opts]) => opts.title)).toEqual([
      'store.editor.linkMissing', 'store.editor.linkInvalid', 'store.editor.linkAccess'
    ])
  })
  it('retains protocol checks and executable confirmation after decoding', async() => {
    writeFileSync(path.join(dirname, 'unsafe.js'), '')
    await click('unsafe%2Ejs?download=1#L3')
    await click('javascript:alert(1)')
    await click('file://remote/unsafe.js')
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1)
    expect(shell.openPath).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
    await click('https://example.com/path#hash')
    expect(shell.openExternal).toHaveBeenCalledWith('https://example.com/path#hash')
  })
  it('discloses external opener limitations without passing the line to the OS', async() => {
    const file = path.join(dirname, 'code.pdf')
    writeFileSync(file, 'test')
    await click('code.pdf:12')
    expect(shell.openPath).toHaveBeenCalledWith(file)
    expect(send).toHaveBeenCalledWith('annotamd::show-notification', {
      type: 'warning', title: 'store.editor.linkExternalPosition'
    })
  })
})

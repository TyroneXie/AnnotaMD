import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  clearRendererErrors,
  expectNoRendererErrors,
  launchWithMarkdown
} from './helpers'

test('starts an Agent turn from the live Muya checkpoint when the sidebar snapshot is stale', async() => {
  const runtimeDirectory = mkdtempSync(join(tmpdir(), 'annotamd-agent-checkpoint-'))
  const server = createServer(async(request, response) => {
    for await (const _chunk of request) { /* drain the Pi request */ }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunk = (content: string, done: boolean) => JSON.stringify({
      id: 'chatcmpl-checkpoint',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'checkpoint',
      choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: done ? 'stop' : null }]
    })
    response.write('data: ' + chunk('Live checkpoint accepted.', false) + '\n\n')
    response.end('data: ' + chunk('', true) + '\n\ndata: [DONE]\n\n')
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No test server port')
  writeFileSync(join(runtimeDirectory, 'pi-provider.json'), JSON.stringify({
    providers: [{
      id: 'checkpoint',
      name: 'Local checkpoint test',
      kind: 'openai',
      enabled: true,
      baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
      models: [{ id: 'checkpoint', enabled: true }]
    }],
    defaultProviderId: 'checkpoint'
  }))
  const diskMarkdown = '# Live checkpoint\n\n| A | B |\n| --- | --- |\n| x | a much longer value |\n'
  const { app, page, filePath } = await launchWithMarkdown(
    diskMarkdown,
    { userDataDir: runtimeDirectory, suppressErrorDialog: true }
  )

  try {
    await app.evaluate(({ app }) => {
      const require = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json')
      require('keytar').getPassword = async() => 'local-model-test-key'
    })
    await clearRendererErrors(app)
    await page.locator('.sidebar-agent-toggle').click()
    const pane = page.locator('.annotamd-agent-workspace')
    await expect(pane).toBeVisible()

    const result = await pane.evaluate(async() => {
      type EditorStore = {
        currentFile?: {
          id?: string
          pathname?: string
          markdown?: string
          isSaved?: boolean
        }
      }
      type VueAppRoot = HTMLElement & {
        __vue_app__?: {
          config?: {
            globalProperties?: {
              $pinia?: { _s?: Map<string, unknown> }
            }
          }
        }
      }
      const root = document.querySelector('#app') as VueAppRoot | null
      const editor = root?.__vue_app__?.config?.globalProperties?.$pinia?._s?.get('editor') as
        EditorStore | undefined
      const file = editor?.currentFile
      if (!file?.id || !file.pathname) throw new Error('Agent document context is unavailable.')
      const normalizedPath = file.pathname.replace(/\\/g, '/')
      const encodedPath = encodeURI(normalizedPath).replace(/#/g, '%23').replace(/\?/g, '%3F')
      const documentUri = normalizedPath.startsWith('/')
        ? `file://${encodedPath}`
        : `file:///${encodedPath}`
      return await window.electron.ipcRenderer.invoke('annotamd::ai::send', {
        text: 'Read the current document.',
        selection: {
          mode: 'agent',
          permissionMode: 'full-access',
          templateIds: []
        },
        workspacePath: window.path.dirname(file.pathname),
        documentHandleId: file.id,
        documentId: file.id,
        documentUri,
        filePath: file.pathname,
        documentRevision: 0,
        documentDirty: !file.isSaved,
        markdown: '# Stale sidebar snapshot\n'
      })
    })

    expect(result.turnId).toBeTruthy()
    await expect(pane).toContainText('Live checkpoint accepted.')
    const agentErrors = await pane.locator('.annotamd-agent-error').allTextContents()
    expect(agentErrors, `Unexpected Agent errors: ${agentErrors.join(' | ')}`).toEqual([])
    expect(readFileSync(filePath, 'utf8')).toBe(diskMarkdown)
    await expectNoRendererErrors(app)
  } finally {
    server.closeAllConnections()
    server.close()
    await app.close()
    rmSync(runtimeDirectory, { recursive: true, force: true })
  }
})

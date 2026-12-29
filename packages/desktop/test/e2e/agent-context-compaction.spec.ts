import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { expectNoRendererErrors, launchElectron, sendIpcToRenderer, waitForEditor } from './helpers'

import type { MuyaElement } from './editor-elements'

interface ModelMessage {
  role: string
  content?: unknown
}

const overflowingInput = 'Trigger the selection context limit'

test('compacts a real Pi turn, applies its edit once, and resumes after Electron restarts', async() => {
  test.setTimeout(60_000)
  const root = mkdtempSync(join(tmpdir(), 'annotamd-compaction-'))
  const userDataDir = join(root, 'profile')
  const documentPath = join(root, 'long-document.md')
  const secondPath = join(root, 'new-document.md')
  const oldLine = 'QA original sentence.'
  const newLine = 'QA edited sentence.'
  const selectionLine = 'QA selection overflow phrase.'
  const reference = 'VESPER-7921'
  const remembered = 'Remember the project code ' + reference
  const summarized = 'The project code is ' + reference
  const editPrompt = 'Update the QA line only.'
  const followUp = 'What project code did we decide on?'
  const oversized = 'The sidebar input exceeds the context window'
  const shortened = 'The shorter version of the sidebar input'
  const thresholdHistory = 'Keep this background for proactive compaction.'
  const thresholdPrompt = 'Verify proactive context compaction'
  const thresholdSummary = 'Earlier background preserved in the conversation summary.'
  const wirePrompts: ModelMessage[][] = []
  let editCalls = 0
  let toolFollowUps = 0
  let summaryCalls = 0
  let allowSummary!: () => void
  const summaryGate = new Promise<void>(resolve => { allowSummary = resolve })
  const server = createServer(async(request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const { messages } = JSON.parse(Buffer.concat(chunks).toString()) as { messages: ModelMessage[] }
    wirePrompts.push(messages)
    const current = JSON.stringify(messages.at(-1))
    const system = JSON.stringify(messages[0])
    let delta: Record<string, unknown>
    let finishReason = 'stop'
    let promptTokens = 1200
    if (/summariz/i.test(system) && current.includes(remembered)) {
      summaryCalls += 1
      await summaryGate
      delta = { content: summarized }
    } else if (/summariz/i.test(system) && current.includes(thresholdHistory)) {
      delta = { content: thresholdSummary }
    } else if (current.includes(overflowingInput) || current.includes(oversized) ||
      (messages.at(-1)?.role === 'tool' && ++toolFollowUps === 1)) {
      response.writeHead(400, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({
        error: {
          message: 'This model has a maximum context length of 128000 tokens.',
          code: 'context_length_exceeded',
          type: 'invalid_request_error'
        }
      }))
      return
    } else if (current.includes(editPrompt)) {
      editCalls += 1
      finishReason = 'tool_calls'
      delta = {
        tool_calls: [{
          index: 0,
          id: 'call_qa_edit_once',
          type: 'function',
          function: {
            name: 'edit',
            arguments: JSON.stringify({ path: documentPath, edits: [{ oldText: oldLine, newText: newLine }] })
          }
        }]
      }
    } else if (current.includes(thresholdPrompt)) {
      promptTokens = 124000
      delta = { content: 'Answered before reaching the context limit.' }
    } else if (current.includes(shortened)) {
      delta = {
        content: JSON.stringify(messages).includes(oversized)
          ? 'The failed context still reached the model'
          : 'Accepted the shorter version.'
      }
    } else if (current.includes(followUp)) {
      delta = { content: JSON.stringify(messages).includes(summarized) ? reference : 'Project code unavailable' }
    } else if (messages.at(-1)?.role === 'tool') {
      delta = { content: 'QA edit completed after context recovery.' }
    } else {
      delta = { content: 'Project code recorded.' }
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const record = (delta: Record<string, unknown>, reason: string | null) => ({
      id: 'chatcmpl-qa-context',
      created: 1,
      object: 'chat.completion.chunk',
      model: 'qa-context-model',
      choices: [{ index: 0, delta, finish_reason: reason }]
    })
    response.write('data: ' + JSON.stringify(record({ role: 'assistant', ...delta }, null)) + '\n\n')
    response.write('data: ' + JSON.stringify({
      ...record({}, finishReason), usage: { prompt_tokens: promptTokens, completion_tokens: 20, total_tokens: promptTokens + 20 }
    }) + '\n\n')
    response.end('data: [DONE]\n\n')
  })
  let app: ElectronApplication | undefined
  try {
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing local model server port')
    const original = readFileSync(process.env.ANNOTAMD_QA_DOCUMENT ||
      resolve('../../docs/development/pi-agent-workspace-integration.md'), 'utf8')
    writeFileSync(documentPath, original + '\n\n' + oldLine + '\n\n' + selectionLine + '\n')
    writeFileSync(secondPath, '# Second document\n')
    mkdirSync(join(userDataDir, 'pi-agent'), { recursive: true })
    writeFileSync(join(userDataDir, 'pi-agent', 'settings.json'), JSON.stringify({
      compaction: { keepRecentTokens: 200, reserveTokens: 16384 }
    }))
    writeFileSync(join(userDataDir, 'pi-provider.json'), JSON.stringify({
      providers: [{
        id: 'qa-context',
        name: 'Local context test',
        kind: 'openai',
        enabled: true,
        baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
        models: [{ id: 'qa-context-model', enabled: true }]
      }],
      defaultProviderId: 'qa-context'
    }))

    const open = async(): Promise<Page> => {
      const launched = await launchElectron([documentPath], { userDataDir, suppressErrorDialog: true })
      app = launched.app
      await app.evaluate(({ app }) => {
        const require = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json')
        require('keytar').getPassword = async(service: string, key: string) => {
          if (service !== 'annotamd.ai.workspace' || key !== 'pi-provider:qa-context') {
            throw new Error('Unexpected credential request in context test')
          }
          return 'local-model-test-key'
        }
      })
      await waitForEditor(launched.page)
      const pane = launched.page.locator('.annotamd-agent-workspace')
      if (!await pane.isVisible()) await launched.page.locator('.sidebar-agent-toggle').click()
      await expect(pane).toBeVisible()
      return launched.page
    }
    const send = async(page: Page, text: string): Promise<void> => {
      const pane = page.locator('.annotamd-agent-workspace')
      await pane.getByTestId('ai-composer').fill(text)
      await pane.getByTestId('ai-send').click()
    }

    const page = await open()
    const pane = page.locator('.annotamd-agent-workspace')
    const tab = (name: string) => page.locator('.tabs-container > li').filter({ hasText: name })
    const firstTab = tab('long-document.md')
    const secondTab = tab('new-document.md')
    await send(page, remembered + '\n' + 'Historical detail for compression. '.repeat(110))
    await expect(pane).toContainText('Project code recorded.')
    await send(page, editPrompt)
    await expect(pane.getByTestId('ai-approval-allow-once')).toBeVisible()
    await page.evaluate(path => window.electron.ipcRenderer.send('annotamd::open-file', path, {}), secondPath)
    await expect(secondTab).toHaveClass(/\bactive\b/)
    await expect(pane.locator('.annotamd-agent-message')).toHaveCount(0)
    await expect(pane.getByTestId('ai-delete-current')).toBeDisabled()
    await pane.getByTestId('ai-composer').fill('Second document draft')
    await firstTab.click()
    await expect(pane.getByTestId('ai-composer')).toHaveValue('')
    await expect(pane).toContainText('Project code recorded.')
    await pane.getByTestId('ai-approval-allow-once').click()
    await expect(pane.getByTestId('ai-compacting')).toBeVisible()
    allowSummary()
    await expect(pane).toContainText('QA edit completed after context recovery.')
    await expect(pane.getByTestId('ai-compacting')).toHaveCount(0)
    await expect(pane.locator('.annotamd-agent-error')).toHaveCount(0)
    await expect(pane.getByTestId('ai-change-set-card')).toHaveCount(1)
    await expect(page.locator('.editor-component')).toContainText(newLine)
    await expect.poll(() => readFileSync(documentPath, 'utf8').split(newLine).length - 1).toBe(1)
    // Edit inside the Agent replacement. A rejected rollback must preserve
    // the manual edit and still offer a way to finish reviewing this turn.
    const line = page.locator('.mu-paragraph-content').filter({ hasText: newLine })
    await line.scrollIntoViewIfNeeded()
    await line.evaluate(element => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let text = walker.nextNode() as Text | null
      while (text && !text.data.includes('QA edited')) text = walker.nextNode() as Text | null
      if (!text) throw new Error('Agent replacement not rendered')
      const muya = (element as MuyaElement).__MUYA_BLOCK__.muya
      muya.domNode.focus({ preventScroll: true })
      const range = document.createRange()
      range.setStart(text, 3)
      range.setEnd(text, 9)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      const selection = muya.editor.selection.getSelection()
      if (!selection) throw new Error('No editor selection')
      muya.editor.selection.setSelection(selection.anchor, selection.focus)
      document.dispatchEvent(new Event('selectionchange'))
      element.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
    })
    await page.keyboard.insertText('manual')
    await expect.poll(() => readFileSync(documentPath, 'utf8')).toContain('QA manual sentence.')
    await pane.getByTestId('ai-change-set-rollback').click()
    await expect(pane.locator('.annotamd-agent-change-set-conflict')).toBeVisible()
    await pane.getByTestId('ai-change-set-keep').click()
    await expect(pane.getByTestId('ai-change-set-keep')).toHaveCount(0)
    await expect(page.locator('.editor-component')).toContainText('QA manual sentence.')
    await send(page, 'Confirm after resolving the overlap.')
    await expect(pane.locator('.annotamd-agent-message.is-assistant').last()).toContainText('Project code recorded.')
    expect(editCalls).toBe(1)
    expect(summaryCalls).toBe(1)
    expect(toolFollowUps).toBe(2)
    await expectNoRendererErrors(app!)

    const sessionDir = join(userDataDir, 'pi-agent', 'annotamd-conversations')
    const sessions = readdirSync(sessionDir)
    expect(sessions).toHaveLength(1)
    const entries = readFileSync(join(sessionDir, sessions[0]!), 'utf8').trim().split('\n')
      .map(line => JSON.parse(line))
    expect(entries.filter(entry => entry.type === 'compaction')).toEqual([
      expect.objectContaining({ summary: expect.stringContaining(summarized) })
    ])
    expect(entries.filter(entry => entry.type === 'message' && entry.message.role === 'toolResult')).toHaveLength(1)
    await secondTab.click()
    await expect(pane.getByTestId('ai-composer')).toHaveValue('Second document draft')
    await pane.getByTestId('ai-new-session').click()
    await expect(pane.getByTestId('ai-delete-current')).toBeEnabled()
    await secondTab.locator('.close-icon').click()
    await expect(firstTab).toHaveClass(/\bactive\b/)
    await expect(pane).toContainText('Project code recorded.')
    await app!.close()
    app = undefined

    const reopened = await open()
    const reopenedPane = reopened.locator('.annotamd-agent-workspace')
    await expect(reopenedPane).toContainText('Project code recorded.')
    await send(reopened, followUp)
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant').last()).toContainText(reference)
    const followUpRequest = JSON.stringify(wirePrompts.at(-1))
    expect(followUpRequest).toContain(summarized)
    expect(followUpRequest).not.toContain(remembered)
    expect(readdirSync(sessionDir)).toEqual(sessions)

    await reopened.evaluate(phrase => {
      const editor = document.querySelector('.editor-component') as HTMLElement
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode() as Text | null
      while (node && !node.data.includes(phrase)) node = walker.nextNode() as Text | null
      if (!node) throw new Error('Selection text is unavailable')
      const range = document.createRange()
      const start = node.data.indexOf(phrase)
      range.setStart(node, start)
      range.setEnd(node, start + phrase.length)
      editor.focus()
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      editor.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
    }, selectionLine)
    await reopened.locator('.mu-format-picker li.annotamd_agent').click()
    const card = reopened.locator('.agent-selection-prompt')
    await card.locator('textarea').fill(overflowingInput)
    const requestsBeforeSelection = wirePrompts.length
    await card.locator('textarea').press('Enter')
    await expect(card.locator('.prompt-error')).toHaveText(/context limit|上下文上限/)
    await expect(card.locator('textarea')).toHaveValue(overflowingInput)
    expect(wirePrompts.length - requestsBeforeSelection).toBe(1)
    expect(summaryCalls).toBe(1)
    await card.locator('textarea').press('Escape')
    await expect(card).toHaveCount(0)

    await reopenedPane.getByTestId('ai-new-session').click()
    await send(reopened, oversized)
    await expect(reopenedPane.locator('.annotamd-agent-error')).toHaveText(/context limit|上下文上限/)
    await send(reopened, shortened + '\n' + 'Shortening the request. '.repeat(100))
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant').last())
      .toContainText('Accepted the shorter version.')
    await expect(reopenedPane).toContainText(oversized)
    await expect(reopenedPane.locator('.annotamd-agent-error')).toHaveCount(0)

    const savedSessions = readdirSync(sessionDir)
    await reopenedPane.getByTestId('ai-new-session').click()
    await send(reopened, thresholdHistory + '\n' + 'Background detail for proactive compaction. '.repeat(140))
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant').last()).toContainText('Project code recorded.')
    await send(reopened, thresholdPrompt + '\n' + 'Recent detail to retain. '.repeat(85))
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant').last())
      .toContainText('Answered before reaching the context limit.')
    const thresholdSession = readdirSync(sessionDir).find(name => !savedSessions.includes(name))
    expect(thresholdSession).toBeTruthy()
    await expect.poll(() => readFileSync(join(sessionDir, thresholdSession!), 'utf8').trim().split('\n')
      .map(line => JSON.parse(line))
      .filter(entry => entry.type === 'compaction')
      .map(entry => entry.summary)).toEqual([expect.stringContaining(thresholdSummary)])

    await reopened.locator('.tabs-container > li.active .close-icon').click()
    await expect(reopened.locator('.recent-files-projects')).toBeVisible()
    await expect(reopenedPane.locator('.annotamd-agent-message')).toHaveCount(0)
    await expect(reopenedPane.getByTestId('ai-delete-current')).toBeDisabled()
    await send(reopened, 'Ask from the welcome screen')
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant'))
      .toHaveText(/Project code recorded/)
    expect(JSON.stringify(wirePrompts.at(-1))).not.toContain(thresholdHistory)

    const savedDraftPath = join(root, 'saved-draft.md')
    const draftPrompt = 'Discuss the unsaved document'
    await sendIpcToRenderer(app!, 'annotamd::new-untitled-tab', true, '# Draft document\n')
    await expect(reopened.locator('.editor-component')).toBeVisible()
    await expect(reopenedPane.locator('.annotamd-agent-message')).toHaveCount(0)
    await send(reopened, draftPrompt)
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant'))
      .toHaveText(/Project code recorded/)
    await app!.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async() => ({ canceled: false, filePath })
    }, savedDraftPath)
    await sendIpcToRenderer(app!, 'annotamd::editor-ask-file-save')
    await expect(reopened.locator('.tabs-container > li.active')).toContainText('saved-draft.md')
    await expect(reopenedPane).toContainText(draftPrompt)
    await send(reopened, 'Continue after the first save')
    await expect(reopenedPane.locator('.annotamd-agent-message.is-assistant')).toHaveCount(2)
    expect(JSON.stringify(wirePrompts.at(-1))).toContain(draftPrompt)
    await expectNoRendererErrors(app!)
  } finally {
    allowSummary()
    await app?.close()
    server.closeAllConnections()
    await new Promise<void>(resolve => { server.close(() => resolve()) })
    rmSync(root, { force: true, recursive: true })
  }
})

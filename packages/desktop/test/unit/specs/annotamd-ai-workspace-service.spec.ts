import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiReadiness, AiWorkspaceEvent } from '@shared/types/aiWorkspace'
import type {
  AiHost,
  AiHostConfig,
  AiHostConnectionResult,
  AiHostEvent,
  AiHostModel,
  AiHostRunRequest
} from 'main_renderer/ai/AiHost'
import { AiStore } from 'main_renderer/ai/AiStore'
import type { AiSecretStore } from 'main_renderer/ai/AiSecretStore'
import { AiWorkspaceService } from 'main_renderer/ai/AiWorkspaceService'
import type { AgentDocumentScopeInput } from 'main_renderer/agentDocumentBridge/AgentDocumentScopeService'

class Secrets implements AiSecretStore {
  private readonly values = new Map<string, string>()
  async get(key: string): Promise<string | null> { return this.values.get(key) ?? null }
  async set(key: string, value: string): Promise<void> { this.values.set(key, value) }
  async delete(key: string): Promise<void> { this.values.delete(key) }
}

class FakeHost implements AiHost {
  resolveApproval?: AiHost['resolveApproval']
  readonly providers = ['openai-compatible', 'codex'] as const
  readonly kind: 'api' | 'cli'
  requests: AiHostRunRequest[] = []
  constructor(kind: 'api' | 'cli') { this.kind = kind }
  async listModels(_config: AiHostConfig): Promise<AiHostModel[]> {
    return [{
      id: 'model-1',
      displayName: 'Model One',
      effortLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
    }]
  }

  async testConnection(_config: AiHostConfig): Promise<AiHostConnectionResult> {
    return { success: true, message: 'ok' }
  }

  async run(request: AiHostRunRequest, emit: (event: AiHostEvent) => void): Promise<string> {
    this.requests.push(request)
    emit({ type: 'run-started', runId: request.runId, conversationId: request.conversationId })
    emit({ type: 'text-delta', runId: request.runId, delta: 'Done' })
    emit({ type: 'run-finished', runId: request.runId })
    return 'Done'
  }

  async stop(_runId: string): Promise<boolean> { return true }
  dispose(): void {}
}

const directories: string[] = []
const setup = (options: {
  now?: () => number
  agentWorkspacePath?: string
  piReadiness?: () => Promise<AiReadiness>
} = {}) => {
  const directory = mkdtempSync(join(tmpdir(), 'annotamd-ai-service-'))
  directories.push(directory)
  const apiHost = new FakeHost('api')
  const cliHost = new FakeHost('cli')
  const events: AiWorkspaceEvent[] = []
  const scopes = {
    issued: [] as AgentDocumentScopeInput[],
    revoked: [] as string[],
    issueScope(input: AgentDocumentScopeInput) {
      this.issued.push(input)
      return 'scope-1'
    },
    revokeScope(token: string) { this.revoked.push(token) },
    revokeRun: vi.fn()
  }
  const transaction = {
    sessionId: 'conversation',
    turnId: 'turn',
    documentId: 'doc-1',
    documentUri: 'untitled://doc-1',
    beforeMarkdown: 'old',
    finalMarkdown: 'new',
    mutationCount: 1,
    diff: { additions: 1, deletions: 1, lines: [] },
    status: 'active' as const
  }
  const transactions = {
    getRunTransaction: vi.fn((runId: string) => (
      cliHost.requests.some(request => request.runId === runId)
        ? { ...transaction, turnId: runId }
        : undefined
    )),
    forgetRun: vi.fn(),
    request: vi.fn()
  }
  const captureVersion = vi.fn()
  const service = new AiWorkspaceService({
    captureVersion,
    store: new AiStore({ databasePath: join(directory, 'ai.sqlite'), secrets: new Secrets() }),
    apiHost,
    piHost: Object.assign(cliHost, { getReadiness: options.piReadiness }),
    documentScopes: scopes,
    createMcpLaunchSpec: token => ({
      command: '/annotamd', args: ['/mcp'], env: { ANNOTAMD_AGENT_SCOPE_TOKEN: token }
    }),
    prepareAgentRun: async() => {},
    documentTransactions: transactions,
    ...(options.now ? { now: options.now } : {}),
    ...(options.agentWorkspacePath ? { agentWorkspacePath: options.agentWorkspacePath } : {})
  })
  const owner = {
    id: 5,
    send: (_channel: 'annotamd::ai::event', event: AiWorkspaceEvent) => events.push(event)
  }
  return { service, apiHost, cliHost, events, scopes, transactions, owner, captureVersion }
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('AnnotaMD AI workspace service', () => {
  it('restores the last selected chat per document without selecting it in another window', async() => {
    const { service, owner, events } = setup()
    const otherEvents: AiWorkspaceEvent[] = []
    const other = { ...owner, id: 6, send: (_channel: string, event: AiWorkspaceEvent) => otherEvents.push(event) }
    const documentUri = 'file:///docs/first.md'
    const otherUri = 'file:///docs/second.md'
    await service.getSnapshot(other, { documentUri: otherUri })
    const legacy = service.createConversation(owner, { title: 'Existing history', mode: 'agent' })
    const first = service.createConversation(owner, { title: 'First', mode: 'agent', documentUri })
    service.createConversation(owner, { title: 'Another', mode: 'agent', documentUri })
    service.selectConversation(owner, first.id, documentUri)
    const second = service.createConversation(other, { title: 'Second', mode: 'agent', documentUri: otherUri })

    expect((await service.getSnapshot(owner, { documentUri })).activeConversationId).toBe(first.id)
    expect((await service.getSnapshot(other, { documentUri: otherUri })).activeConversationId).toBe(second.id)
    const welcome = await service.getSnapshot(owner, { documentUri: null })
    expect(welcome.activeConversationId).toBeUndefined()
    expect(welcome.conversations).toContainEqual(legacy)
    expect((await service.getSnapshot(owner, { documentUri, conversationId: legacy.id })).activeConversationId)
      .toBe(legacy.id)
    expect(otherEvents.filter(event => event.type === 'conversation-selected').map(event => event.conversationId))
      .toEqual([second.id])
    expect(events.filter(event => event.type === 'conversation-selected').map(event => event.conversationId))
      .not.toContain(second.id)
    service.dispose()
  })

  it('runs isolated selection requests and sends regular Pi turns through direct document scope', async() => {
    const { service, owner, cliHost, scopes } = setup({
      piReadiness: async() => ({
        status: 'ready', modelId: 'endpoint/model', modelIds: ['endpoint/model', 'endpoint/other']
      })
    })
    const request = {
      requestId: 'selection-1',
      instruction: 'Rewrite the excerpt',
      modelId: 'endpoint/other',
      context: {
        documentName: 'draft.md',
        blockPath: '2/0',
        startOffset: 4,
        endOffset: 7,
        selectedText: 'old',
        selectedMarkdown: 'old',
        before: 'The ',
        after: ' draft.'
      }
    }
    vi.spyOn(cliHost, 'run').mockImplementationOnce(async(input) => {
      cliHost.requests.push(input)
      expect(service.stopSelection(owner.id + 1, request.requestId)).toBe(false)
      return '```json\n{"kind":"replacement","text":"Updated the wording.","replacementMarkdown":"new"}\n```'
    })

    await expect(service.runSelection(owner.id, request)).resolves.toEqual({
      kind: 'replacement', text: 'Updated the wording.', replacementMarkdown: 'new'
    })
    await expect(service.runSelection(owner.id, {
      ...request, requestId: 'selection-2', instruction: 'What does this mean?'
    })).resolves.toEqual({ kind: 'answer', text: 'Done' })
    expect(service.listConversations(owner)).toEqual([])
    expect(scopes.issued).toEqual([])
    expect(cliHost.requests[0]).toMatchObject({ mode: 'selection', config: { model: 'endpoint/other' } })
    expect(cliHost.requests[0]?.messages[0]?.content).toContain(JSON.stringify(request.context))
    expect(cliHost.requests[1]?.messages).toHaveLength(1)
    expect(cliHost.requests[1]?.messages[0]?.content).not.toContain(request.instruction)

    await service.sendAndWait(owner, {
      text: 'Review the draft',
      workspacePath: '',
      selection: { mode: 'agent', permissionMode: 'request' as const, templateIds: [] },
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1,
      selectionText: 'old'
    })
    expect(cliHost.requests[2]).toMatchObject({ documentScopeToken: 'scope-1', selectionText: 'old' })
    expect(cliHost.requests[2]?.mcp).toBeUndefined()
    service.dispose()
  })

  it('sends only the current Pi turn and supplies prior text separately for migration', async() => {
    const { service, owner, cliHost, transactions } = setup({
      piReadiness: async() => ({
        status: 'ready', modelId: 'endpoint/model', modelIds: ['endpoint/model']
      })
    })
    transactions.getRunTransaction.mockReturnValue(undefined)
    const request = {
      text: 'Remember this detail.',
      workspacePath: '',
      selection: { mode: 'agent' as const, permissionMode: 'request' as const, templateIds: [] },
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'Document',
      documentRevision: 1
    }
    const first = await service.sendAndWait(owner, request)
    const second = await service.sendAndWait(owner, {
      ...request, conversationId: first.conversationId, text: 'What was the detail?'
    })
    expect(second.conversationId).toBe(first.conversationId)
    expect(cliHost.requests[1]?.messages).toEqual([{ role: 'user', content: 'What was the detail?' }])
    expect(cliHost.requests[1]?.loadLegacyHistory?.()).toEqual([
      { role: 'user', content: 'Remember this detail.' },
      { role: 'assistant', content: 'Done' }
    ])
    service.dispose()
  })

  it('keeps legacy history while publishing only the usable Pi configuration', async() => {
    let readiness: AiReadiness = { status: 'missing', setupIssue: 'provider', modelIds: [] }
    const { service, events, owner } = setup({ piReadiness: async() => readiness })
    const legacy = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' },
      isDefault: true
    })
    const conversation = service.createConversation(owner, {
      title: 'Old conversation', mode: 'agent', permissionMode: 'request' as const, configId: legacy.id, templateIds: []
    })
    expect(await service.listConfigs(owner)).toEqual([])
    readiness = { status: 'ready', modelId: 'endpoint/model', modelIds: ['endpoint/model'] }
    await service.notifyPiSettingsChanged()
    const snapshot = await service.getSnapshot(owner)
    expect(snapshot.configs).toMatchObject([{ id: snapshot.readiness.configId, provider: 'pi' }])
    expect(snapshot.conversations).toContainEqual(conversation)
    await expect(service.send(owner, {
      text: 'Try the old config',
      workspacePath: '',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: legacy.id, templateIds: [] }
    })).rejects.toThrow('This Agent configuration is unavailable')
    readiness = { status: 'missing', setupIssue: 'provider', modelIds: [] }
    await service.notifyPiSettingsChanged()
    expect(events.at(-1)).toEqual({ type: 'readiness', readiness, configs: [] })
    expect((await service.getSnapshot(owner)).conversations).toContainEqual(conversation)
    service.dispose()
  })

  it('renames a conversation and emits the persisted update', async() => {
    const { service, events, owner } = setup()
    const conversation = service.createConversation(owner, {
      title: 'Old title', mode: 'agent', permissionMode: 'request' as const, templateIds: []
    })

    const renamed = service.renameConversation(owner, conversation.id, '  New   title  ')

    expect(renamed.title).toBe('New title')
    expect(service.listConversations(owner).find(item => item.id === conversation.id)?.title)
      .toBe('New title')
    expect(events).toContainEqual({ type: 'conversation-updated', conversation: renamed })
    service.dispose()
  })

  it('preserves each model\'s provider-reported effort levels for the sidebar', async() => {
    const { service, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })

    await expect(service.listModels(owner, config.id)).resolves.toEqual([{
      id: 'model-1',
      name: 'Model One',
      provider: 'codex',
      effortLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
    }])
    service.dispose()
  })

  it('passes validated turn-only attachments to the CLI host', async() => {
    const { service, cliHost, owner } = setup()
    await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' },
      isDefault: true
    })

    await service.sendAndWait(owner, {
      text: 'Review these references',
      selection: { mode: 'agent', permissionMode: 'request' as const, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1,
      attachments: [{
        kind: 'text',
        name: 'notes.md',
        content: '# Notes'
      }, {
        kind: 'image',
        name: 'diagram.png',
        mediaType: 'image/png',
        data: Buffer.from('image').toString('base64'),
        sizeBytes: 5
      }]
    })

    expect(cliHost.requests[0]?.attachments).toMatchObject([
      { kind: 'text', name: 'notes.md', content: '# Notes' },
      { kind: 'image', name: 'diagram.png', sizeBytes: 5 }
    ])
    service.dispose()
  })

  it('runs native CLIs from the fixed AnnotaMD project while preserving active workspace access', async() => {
    const { service, cliHost, owner } = setup({ agentWorkspacePath: '/annotamd/agent-workspace' })
    await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' },
      isDefault: true
    })

    await service.sendAndWait(owner, {
      text: 'Review this project',
      selection: { mode: 'agent', permissionMode: 'request' as const, templateIds: [] },
      workspacePath: '/workspace/project'
    })

    expect(cliHost.requests[0]).toMatchObject({
      workspacePath: '/annotamd/agent-workspace',
      additionalWorkspacePaths: ['/workspace/project'],
      workspaceProject: {
        name: 'AnnotaMD',
        idempotencyKey: 'annotamd-agent-workspace-v1'
      }
    })
    service.dispose()
  })

  it('passes the exact active AnnotaMD document identity to the CLI host', async() => {
    const { service, cliHost, owner } = setup()
    await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' },
      isDefault: true
    })

    await service.sendAndWait(owner, {
      text: 'Summarize the current document',
      selection: { mode: 'agent', permissionMode: 'request' as const, templateIds: [] },
      workspacePath: '/workspace/project',
      documentHandleId: 'handle-1',
      documentId: 'document-1',
      documentUri: 'annotamd://document/document-1',
      markdown: '# Live document\n',
      documentRevision: 1
    })

    expect(cliHost.requests[0]?.activeDocument).toEqual({
      documentId: 'document-1',
      documentUri: 'annotamd://document/document-1'
    })
    service.dispose()
  })

  it('lets comment turns await the same streamed Host completion used by the sidebar', async() => {
    const { service, cliHost, owner } = setup()
    const started: Array<{ conversationId: string; turnId: string }> = []
    await service.saveConfig(owner, {
      input: { name: 'Default Agent', kind: 'cli', provider: 'codex' },
      isDefault: true
    })
    const completion = await service.sendAndWait(owner, {
      text: 'Comment task',
      selection: { mode: 'agent', permissionMode: 'request' as const, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1
    }, 19, turn => started.push(turn))

    expect(cliHost.requests).toHaveLength(1)
    expect(started).toHaveLength(1)
    expect(started[0]?.turnId).toBe(cliHost.requests[0]?.runId)
    expect(completion).toMatchObject({
      status: 'completed',
      assistantMessage: { content: 'Done', status: 'complete' }
    })
    service.dispose()
  })

  it('streams Ask through an API config and persists the conversation', async() => {
    const { service, apiHost, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: {
        name: 'Ask API',
        kind: 'api',
        provider: 'openai-compatible',
        baseUrl: 'https://example.test/v1',
        apiKey: 'secret',
        defaultModelId: 'model-1'
      }
    })
    const result = await service.send(owner, {
      text: 'Hello',
      selection: { mode: 'ask', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: ''
    }, 9)
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })
    expect(apiHost.requests).toHaveLength(1)
    expect((await service.getSnapshot(owner)).messages.at(-1)).toMatchObject({
      id: result.assistantMessageId,
      content: 'Done',
      status: 'complete'
    })
    service.dispose()
  })

  it('persists assistant text after tool activity as a separate message segment', async() => {
    const { service, cliHost, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    vi.spyOn(cliHost, 'run').mockImplementation(async(request, emit) => {
      cliHost.requests.push(request)
      emit({ type: 'run-started', runId: request.runId, conversationId: request.conversationId })
      emit({ type: 'text-delta', runId: request.runId, delta: 'I will inspect the document.' })
      emit({
        type: 'tool-started',
        runId: request.runId,
        toolCallId: 'tool-1',
        toolName: 'readDocument'
      })
      emit({
        type: 'tool-finished',
        runId: request.runId,
        toolCallId: 'tool-1',
        toolName: 'readDocument',
        output: 'Document read',
        isError: false
      })
      emit({ type: 'text-delta', runId: request.runId, delta: 'The review is complete.' })
      emit({ type: 'run-finished', runId: request.runId })
      return 'The review is complete.'
    })

    const result = await service.send(owner, {
      text: 'Review the document',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace'
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    const messages = (await service.getSnapshot(owner)).messages.filter(message => (
      message.toolName !== 'annotamd:run-summary'
    ))
    expect(messages.map(message => [message.role, message.content])).toEqual([
      ['user', 'Review the document'],
      ['assistant', 'I will inspect the document.'],
      ['tool', 'Document read'],
      ['assistant', 'The review is complete.']
    ])
    expect(messages[1]?.id).toBe(result.assistantMessageId)
    service.dispose()
  })

  it('persists provider reasoning and run duration as process metadata', async() => {
    let now = 1_000
    const { service, cliHost, events, owner } = setup({ now: () => now })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    vi.spyOn(cliHost, 'run').mockImplementation(async(request, emit) => {
      cliHost.requests.push(request)
      emit({ type: 'run-started', runId: request.runId, conversationId: request.conversationId })
      emit({ type: 'reasoning-delta', runId: request.runId, delta: 'Checking the document structure.' })
      emit({ type: 'text-delta', runId: request.runId, delta: 'I will inspect the document.' })
      emit({
        type: 'tool-started', runId: request.runId, toolCallId: 'tool-1', toolName: 'readDocument'
      })
      emit({
        type: 'tool-finished',
        runId: request.runId,
        toolCallId: 'tool-1',
        toolName: 'readDocument',
        output: 'Document read',
        isError: false
      })
      emit({ type: 'text-delta', runId: request.runId, delta: 'The review is complete.' })
      now = 3_500
      emit({ type: 'run-finished', runId: request.runId })
      return 'The review is complete.'
    })

    await service.send(owner, {
      text: 'Review the document',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace'
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    const messages = (await service.getSnapshot(owner)).messages
    expect(messages.map(message => [message.role, message.toolName, message.content])).toEqual([
      ['user', undefined, 'Review the document'],
      ['system', 'annotamd:run-summary', JSON.stringify({ durationMs: 2_500 })],
      ['system', 'annotamd:reasoning', 'Checking the document structure.'],
      ['assistant', undefined, 'I will inspect the document.'],
      ['tool', 'readDocument', 'Document read'],
      ['assistant', undefined, 'The review is complete.']
    ])
    expect(events).toContainEqual(expect.objectContaining({
      type: 'message-delta',
      role: 'system',
      toolName: 'annotamd:reasoning',
      delta: 'Checking the document structure.'
    }))
    service.dispose()
  })

  it('persists the run failure reason in process metadata', async() => {
    let now = 1_000
    const { service, cliHost, owner } = setup({ now: () => now })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    vi.spyOn(cliHost, 'run').mockImplementation(async(request) => {
      cliHost.requests.push(request)
      now = 2_500
      throw new Error('CLI process exited with code 1')
    })

    await service.send(owner, {
      text: 'Review the document',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace'
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    const summary = (await service.getSnapshot(owner)).messages.find(message => (
      message.toolName === 'annotamd:run-summary'
    ))
    expect(summary).toMatchObject({ status: 'failed' })
    expect(JSON.parse(summary?.content ?? '{}')).toEqual({
      durationMs: 1_500,
      error: 'CLI process exited with code 1'
    })
    service.dispose()
  })

  it('continues a matching conversation and forks when its workspace identity changes', async() => {
    const { service, apiHost, events, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: {
        name: 'Ask API',
        kind: 'api',
        provider: 'openai-compatible',
        baseUrl: 'https://example.test/v1',
        apiKey: 'secret',
        defaultModelId: 'model-1'
      }
    })
    const first = await service.send(owner, {
      text: 'First',
      selection: { mode: 'ask', permissionMode: 'request' as const, configId: config.id, templateIds: ['template-1'] },
      workspacePath: '/workspace/one'
    })
    await vi.waitFor(() => expect(apiHost.requests).toHaveLength(1))
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    const continued = await service.send(owner, {
      conversationId: first.conversationId,
      text: 'Second',
      selection: { mode: 'ask', permissionMode: 'request' as const, configId: config.id, templateIds: ['template-1'] },
      workspacePath: '/workspace/one'
    })
    await vi.waitFor(() => expect(apiHost.requests).toHaveLength(2))
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    const forked = await service.send(owner, {
      conversationId: first.conversationId,
      text: 'Third',
      selection: { mode: 'ask', permissionMode: 'request' as const, configId: config.id, templateIds: ['template-1'] },
      workspacePath: '/workspace/two'
    })
    await vi.waitFor(() => expect(apiHost.requests).toHaveLength(3))

    expect(continued.conversationId).toBe(first.conversationId)
    expect(forked.conversationId).not.toBe(first.conversationId)
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'conversation-selected',
        conversationId: forked.conversationId
      })
    ]))
    expect(service.listConversations(owner)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: first.conversationId,
        provider: 'openai-compatible',
        modelId: 'model-1',
        templateIds: ['template-1'],
        workspacePath: '/workspace/one'
      }),
      expect.objectContaining({
        id: forked.conversationId,
        workspacePath: '/workspace/two'
      })
    ]))
    service.dispose()
  })

  it('titles a manually-created empty conversation from its first user message', async() => {
    const { service, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: {
        name: 'Ask API',
        kind: 'api',
        provider: 'openai-compatible',
        baseUrl: 'https://example.test/v1',
        apiKey: 'secret'
      }
    })
    const conversation = service.createConversation(owner, {
      title: 'New conversation',
      mode: 'ask',
      permissionMode: 'request' as const,
      configId: config.id,
      templateIds: []
    })

    await service.send(owner, {
      conversationId: conversation.id,
      text: 'First prompt becomes the title\nMore detail',
      selection: { mode: 'ask', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: ''
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    expect(service.listConversations(owner)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: conversation.id,
        title: 'First prompt becomes the title'
      })
    ]))
    service.dispose()
  })

  it('scopes Agent MCP access, persists a real change set and revokes the token', async() => {
    const { service, cliHost, scopes, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    const result = await service.send(owner, {
      text: 'Edit it',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 3,
      documentDirty: true,
      selectionText: 'selected passage'
    }, 19)
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })
    expect(scopes.issued[0]).toMatchObject({
      windowId: 19,
      conversationId: result.conversationId,
      selectionText: 'selected passage'
    })
    expect(cliHost.requests[0].mcp?.env?.ANNOTAMD_AGENT_SCOPE_TOKEN).toBe('scope-1')
    expect((await service.getSnapshot(owner)).changeSets).toMatchObject([{
      turnId: result.turnId,
      status: 'applied-unreviewed',
      originalContent: 'old',
      appliedContent: 'new'
    }])
    expect(scopes.revoked).toContain('scope-1')
    service.dispose()
  })

  it('surfaces a native CLI approval and returns the user decision to the same run', async() => {
    const { service, cliHost, events, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    let resume: (() => void) | undefined
    vi.spyOn(cliHost, 'run').mockImplementation(async(request, emit) => {
      cliHost.requests.push(request)
      emit({ type: 'run-started', runId: request.runId, conversationId: request.conversationId })
      emit({
        type: 'approval-requested',
        runId: request.runId,
        approvalId: `${request.runId}:approval-1`,
        provider: 'codex',
        kind: 'command',
        title: 'Codex requests permission to run a command',
        command: 'npm test',
        options: ['allow-once', 'allow-session', 'deny']
      })
      await new Promise<void>(resolve => { resume = resolve })
      emit({ type: 'text-delta', runId: request.runId, delta: 'Done' })
      emit({ type: 'run-finished', runId: request.runId })
      return 'Done'
    })
    cliHost.resolveApproval = vi.fn(async() => {
      resume?.()
      return true
    })

    const result = await service.send(owner, {
      text: 'Run the checks',
      selection: {
        mode: 'agent',
        configId: config.id,
        permissionMode: 'request' as const,
        templateIds: []
      },
      workspacePath: '/workspace'
    })
    await vi.waitFor(() => {
      expect(events).toContainEqual(expect.objectContaining({
        type: 'approval-requested',
        approval: expect.objectContaining({
          runId: result.turnId,
          command: 'npm test'
        })
      }))
    })

    await expect(service.resolveApproval(owner, {
      conversationId: result.conversationId,
      runId: result.turnId,
      approvalId: `${result.turnId}:approval-1`,
      decision: 'allow-session'
    })).resolves.toBe(true)
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })
    expect(cliHost.resolveApproval).toHaveBeenCalledWith(
      result.turnId,
      `${result.turnId}:approval-1`,
      'allow-session'
    )
    expect(events).toContainEqual({
      type: 'approval-resolved',
      conversationId: result.conversationId,
      turnId: result.turnId,
      approvalId: `${result.turnId}:approval-1`,
      decision: 'allow-session'
    })
    service.dispose()
  })

  it('collects a native CLI file write into the current-document Diff checkpoint', async() => {
    const { service, cliHost, transactions, owner } = setup()
    const filePath = join(directories.at(-1)!, 'note.md')
    writeFileSync(filePath, 'before\n', 'utf8')
    transactions.getRunTransaction.mockReturnValue(undefined)
    transactions.request.mockImplementation(async(_windowId, request) => {
      const transaction = {
        sessionId: request.sessionId,
        turnId: request.turnId,
        documentId: 'doc-1',
        documentUri: `file://${filePath}`,
        filePath,
        beforeMarkdown: 'before\n',
        finalMarkdown: request.action === 'mutate' ? request.nextMarkdown : 'before\n',
        mutationCount: request.action === 'mutate' ? 1 : 0,
        diff: { additions: request.action === 'mutate' ? 1 : 0, deletions: request.action === 'mutate' ? 1 : 0, lines: [] },
        status: 'active' as const
      }
      if (request.action === 'begin') return { status: 'started' as const, transaction }
      if (request.action === 'mutate') {
        return {
          status: 'applied' as const,
          transaction,
          appliedMarkdown: request.nextMarkdown,
          changed: false
        }
      }
      throw new Error(`Unexpected transaction action: ${request.action}`)
    })
    vi.spyOn(cliHost, 'run').mockImplementation(async(request, emit) => {
      cliHost.requests.push(request)
      emit({ type: 'run-started', runId: request.runId, conversationId: request.conversationId })
      writeFileSync(filePath, 'after\n', 'utf8')
      emit({ type: 'run-finished', runId: request.runId })
      return 'Changed the document.'
    })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })

    const result = await service.send(owner, {
      text: 'Edit it',
      selection: {
        mode: 'agent', configId: config.id, permissionMode: 'request' as const, templateIds: []
      },
      workspacePath: join(directories.at(-1)!),
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: `file://${filePath}`,
      filePath,
      markdown: 'before\n',
      documentRevision: 1,
      documentDirty: false
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    expect(transactions.request).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({
      action: 'mutate',
      turnId: result.turnId,
      expectedMarkdown: 'before\n',
      nextMarkdown: 'after\n',
      canonicalizeCandidate: true
    }))
    expect(service.listChangeSets(owner, result.conversationId)).toEqual([
      expect.objectContaining({
        originalContent: 'before\n',
        appliedContent: 'after\n',
        status: 'applied-unreviewed'
      })
    ])
    service.dispose()
  })

  it('does not mistake an unchanged non-canonical disk file for a native CLI write', async() => {
    const { service, transactions, owner } = setup()
    const filePath = join(directories.at(-1)!, 'compact-table.md')
    const diskMarkdown = '| A | B |\n| --- | --- |\n| x | longer value |\n'
    const liveMarkdown = '| A | B            |\n| - | ------------ |\n| x | longer value |\n'
    writeFileSync(filePath, diskMarkdown, 'utf8')
    transactions.getRunTransaction.mockReturnValue(undefined)
    transactions.request.mockImplementation(async(_windowId, request) => {
      const transaction = {
        sessionId: request.sessionId,
        turnId: request.turnId,
        documentId: 'doc-1',
        documentUri: `file://${filePath}`,
        filePath,
        beforeMarkdown: liveMarkdown,
        finalMarkdown: liveMarkdown,
        mutationCount: 0,
        diff: { additions: 0, deletions: 0, lines: [] },
        status: request.action === 'keep' ? 'kept' as const : 'active' as const
      }
      if (request.action === 'begin') return { status: 'started' as const, transaction }
      if (request.action === 'keep') return { status: 'kept' as const, transaction, changed: false as const }
      throw new Error(`Unexpected transaction action: ${request.action}`)
    })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })

    const completion = await service.sendAndWait(owner, {
      text: 'Summarize it without editing',
      selection: {
        mode: 'agent', configId: config.id, permissionMode: 'request' as const, templateIds: []
      },
      workspacePath: join(directories.at(-1)!),
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: `file://${filePath}`,
      filePath,
      markdown: liveMarkdown,
      documentRevision: 1,
      documentDirty: false
    })

    expect(completion.status).toBe('completed')
    expect(transactions.request).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({
      action: 'keep',
      turnId: completion.turnId
    }))
    expect(transactions.request).not.toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({
      action: 'mutate'
    }))
    service.dispose()
  })

  it('uses the live Muya checkpoint when the sidebar document snapshot is stale', async() => {
    const { service, captureVersion, scopes, transactions, owner } = setup()
    const filePath = join(directories.at(-1)!, 'live.md')
    writeFileSync(filePath, 'live\n', 'utf8')
    transactions.getRunTransaction.mockReturnValue(undefined)
    transactions.request.mockImplementation(async(_windowId, request) => {
      const transaction = {
        sessionId: request.sessionId,
        turnId: request.turnId,
        documentId: 'doc-1',
        documentUri: `file://${filePath}`,
        filePath,
        beforeMarkdown: 'live\n',
        finalMarkdown: 'live\n',
        mutationCount: 0,
        diff: { additions: 0, deletions: 0, lines: [] },
        status: request.action === 'keep' ? 'kept' as const : 'active' as const
      }
      if (request.action === 'begin') return { status: 'started' as const, transaction }
      if (request.action === 'keep') return { status: 'kept' as const, transaction, changed: false as const }
      throw new Error(`Unexpected transaction action: ${request.action}`)
    })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })

    await service.sendAndWait(owner, {
      text: 'Summarize it',
      selection: {
        mode: 'agent', configId: config.id, permissionMode: 'request' as const, templateIds: []
      },
      workspacePath: join(directories.at(-1)!),
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: `file://${filePath}`,
      filePath,
      markdown: 'stale\n',
      documentRevision: 1,
      documentDirty: false
    })

    expect(captureVersion).toHaveBeenCalledWith(filePath, 'live\n')
    expect(transactions.request).toHaveBeenCalledWith(expect.any(Number), expect.not.objectContaining({
      action: 'begin',
      expectedMarkdown: expect.anything()
    }))
    expect(scopes.issued).toContainEqual(expect.objectContaining({
      document: expect.objectContaining({
        markdown: 'live\n'
      })
    }))
    service.dispose()
  })

  it('rejects an editor that becomes dirty while the Agent checkpoint is being captured', async() => {
    const { service, transactions, owner } = setup()
    const filePath = join(directories.at(-1)!, 'dirty-during-send.md')
    writeFileSync(filePath, 'before\n', 'utf8')
    transactions.request.mockImplementation(async(_windowId, request) => {
      const transaction = {
        sessionId: request.sessionId,
        turnId: request.turnId,
        documentId: 'doc-1',
        documentUri: `file://${filePath}`,
        filePath,
        beforeMarkdown: 'typed but unsaved\n',
        finalMarkdown: 'typed but unsaved\n',
        mutationCount: 0,
        diff: { additions: 0, deletions: 0, lines: [] },
        status: request.action === 'keep' ? 'kept' as const : 'active' as const
      }
      if (request.action === 'begin') {
        return { status: 'started' as const, transaction, documentDirty: true }
      }
      if (request.action === 'keep') return { status: 'kept' as const, transaction, changed: false as const }
      throw new Error(`Unexpected transaction action: ${request.action}`)
    })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })

    await expect(service.send(owner, {
      text: 'Edit it',
      selection: {
        mode: 'agent', configId: config.id, permissionMode: 'request' as const, templateIds: []
      },
      workspacePath: join(directories.at(-1)!),
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: `file://${filePath}`,
      filePath,
      markdown: 'before\n',
      documentRevision: 1,
      documentDirty: false
    })).rejects.toThrow('Save the current document')
    expect(transactions.request).toHaveBeenLastCalledWith(expect.any(Number), expect.objectContaining({
      action: 'keep'
    }))
    service.dispose()
  })

  it('closes an unchanged native CLI document checkpoint without creating a Diff', async() => {
    const { service, transactions, owner } = setup()
    const filePath = join(directories.at(-1)!, 'unchanged.md')
    writeFileSync(filePath, 'same\n', 'utf8')
    transactions.getRunTransaction.mockReturnValue(undefined)
    transactions.request.mockImplementation(async(_windowId, request) => {
      const transaction = {
        sessionId: request.sessionId,
        turnId: request.turnId,
        documentId: 'doc-1',
        documentUri: `file://${filePath}`,
        filePath,
        beforeMarkdown: 'same\n',
        finalMarkdown: 'same\n',
        mutationCount: 0,
        diff: { additions: 0, deletions: 0, lines: [] },
        status: request.action === 'keep' ? 'kept' as const : 'active' as const
      }
      if (request.action === 'begin') return { status: 'started' as const, transaction }
      if (request.action === 'keep') return { status: 'kept' as const, transaction, changed: false as const }
      throw new Error(`Unexpected transaction action: ${request.action}`)
    })
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })

    const result = await service.send(owner, {
      text: 'Read only',
      selection: {
        mode: 'agent', configId: config.id, permissionMode: 'request' as const, templateIds: []
      },
      workspacePath: join(directories.at(-1)!),
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: `file://${filePath}`,
      filePath,
      markdown: 'same\n',
      documentRevision: 1,
      documentDirty: false
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    expect(transactions.request).toHaveBeenCalledWith(expect.any(Number), {
      action: 'keep',
      sessionId: result.conversationId,
      turnId: result.turnId
    })
    expect(service.listChangeSets(owner, result.conversationId)).toEqual([])
    service.dispose()
  })

  it('keeps the Ask/API and Agent/CLI boundary strict', async() => {
    const { service, owner } = setup()
    const api = await service.saveConfig(owner, {
      input: {
        name: 'API',
        kind: 'api',
        provider: 'openai-compatible',
        baseUrl: 'https://example.test/v1',
        apiKey: 'secret'
      }
    })
    const cli = await service.saveConfig(owner, {
      input: { name: 'CLI', kind: 'cli', provider: 'codex' }
    })
    await expect(service.send(owner, {
      text: 'No', selection: { mode: 'ask', permissionMode: 'request' as const, configId: cli.id, templateIds: [] }, workspacePath: ''
    })).rejects.toThrow('Ask mode requires an API')
    await expect(service.send(owner, {
      text: 'No', selection: { mode: 'agent', permissionMode: 'request' as const, configId: api.id, templateIds: [] }, workspacePath: ''
    })).rejects.toThrow('Agent mode requires a local CLI')
    service.dispose()
  })

  it('selects a mode-compatible config when the global default has the other kind', async() => {
    const { service, apiHost, cliHost, owner } = setup()
    await service.saveConfig(owner, {
      input: {
        name: 'Default API',
        kind: 'api',
        provider: 'openai-compatible',
        baseUrl: 'https://example.test/v1',
        apiKey: 'secret'
      },
      isDefault: true
    })
    await service.saveConfig(owner, {
      input: { name: 'Agent CLI', kind: 'cli', provider: 'codex' },
      isDefault: false
    })
    await service.send(owner, {
      text: 'Ask', selection: { mode: 'ask', permissionMode: 'request' as const, templateIds: [] }, workspacePath: ''
    })
    await vi.waitFor(() => expect(apiHost.requests).toHaveLength(1))
    await service.send(owner, {
      text: 'Edit',
      selection: { mode: 'agent', permissionMode: 'request' as const, templateIds: [] },
      workspacePath: '',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1
    })
    await vi.waitFor(() => expect(cliHost.requests).toHaveLength(1))
    service.dispose()
  })

  it('does not delete the only rollback record for an unreviewed Agent change', async() => {
    const { service, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    const result = await service.send(owner, {
      text: 'Edit',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    await expect(service.deleteConversation(owner, result.conversationId)).rejects.toThrow(
      'Keep or roll back'
    )
    expect(service.listConversations(owner)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: result.conversationId })
    ]))
    service.dispose()
  })

  it('passes the persisted transaction checkpoint when resolving after renderer restart', async() => {
    const { service, owner, transactions } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    const result = await service.send(owner, {
      text: 'Edit',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })
    const [changeSet] = service.listChangeSets(owner, result.conversationId)
    if (!changeSet?.transaction) throw new Error('Expected persisted transaction')
    transactions.request.mockResolvedValueOnce({ status: 'conflicted', reason: 'agent-user-edits-overlap' })
    const conflict = await service.resolveChangeSet(owner, { changeSetId: changeSet.id, action: 'rollback' }, 19)
    expect(conflict.changeSet.status).toBe('applied-unreviewed')
    expect(conflict.changeSet.message).toBeTruthy()
    transactions.request.mockResolvedValue({
      status: 'kept',
      transaction: { ...changeSet.transaction, status: 'kept' },
      changed: false
    })

    await service.resolveChangeSet(owner, {
      changeSetId: changeSet.id,
      action: 'keep'
    }, 19)

    expect(transactions.request).toHaveBeenCalledWith(19, {
      action: 'keep',
      sessionId: result.conversationId,
      turnId: result.turnId,
      transaction: changeSet.transaction
    })
    service.dispose()
  })

  it('requires the pending document change to be resolved before another Agent turn', async() => {
    const { service, owner } = setup()
    const config = await service.saveConfig(owner, {
      input: { name: 'Codex', kind: 'cli', provider: 'codex' }
    })
    await service.send(owner, {
      text: 'First edit',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'old',
      documentRevision: 1
    })
    await vi.waitFor(async() => {
      expect((await service.getSnapshot(owner)).running).toBe(false)
    })

    await expect(service.send(owner, {
      text: 'Second edit',
      selection: { mode: 'agent', permissionMode: 'request' as const, configId: config.id, templateIds: [] },
      workspacePath: '/workspace',
      documentHandleId: 'handle-1',
      documentId: 'doc-1',
      documentUri: 'untitled://doc-1',
      markdown: 'new',
      documentRevision: 2
    })).rejects.toThrow('Keep or roll back the pending Agent document changes')
    service.dispose()
  })
})

// @vitest-environment node

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnnotaMDCommentDocument } from '../../../src/shared/types/comments'
import {
  PiAgentHost,
  type PiAgentDocumentScopes
} from '../../../src/main/ai/PiAgentHost'
import { AiRunStoppedError, type AiHostEvent, type AiHostRunRequest } from '../../../src/main/ai/AiHost'
import { hashAgentDocument } from '../../../src/main/agentDocumentBridge/AgentDocumentScopeService'
import { buildModelsConfig, fetchPiModels, readPiSettings, writePiSettings } from '../../../src/main/ai/PiProviderSettings'
import {
  decodePiBridgeEnvelope,
  encodePiBridgeEnvelope,
  type PiRpcProcessOptions
} from '../../../src/main/piWorkspace/PiRpcProcessManager'

type RuntimeMessageListener = (message: unknown) => void
type RuntimeExitListener = (error: Error) => void

class FakePiRuntime {
  currentState = {
    model: { provider: 'test-endpoint', id: 'test-model' },
    isStreaming: false,
    sessionId: 'session-1'
  }

  readonly prompts: string[] = []
  readonly autoCompactionSettings: boolean[] = []
  readonly responses: Array<{ requestId: string; response: { value: string } | { cancelled: true } }> = []
  abortCalls = 0
  disposeCalls = 0
  private readonly messageListeners = new Set<RuntimeMessageListener>()
  private readonly exitListeners = new Set<RuntimeExitListener>()

  async start(): Promise<{ readiness: { status: 'ready'; model: string } }> {
    return { readiness: { status: 'ready', model: 'test-endpoint/test-model' } }
  }

  async getAvailableModels(): Promise<Array<{ provider: string; id: string; name?: string }>> {
    return [
      { provider: 'test-endpoint', id: 'test-model', name: 'Test model' },
      { provider: 'outside-settings', id: 'second' }
    ]
  }

  async getAvailableThinkingLevels(): Promise<string[]> {
    return ['off', 'high', 'xhigh']
  }

  async setAutoCompaction(enabled: boolean): Promise<void> {
    this.autoCompactionSettings.push(enabled)
  }

  async prompt(message: string): Promise<void> {
    this.prompts.push(message)
  }

  async abort(): Promise<void> {
    this.abortCalls += 1
  }

  respondToExtension(
    requestId: string,
    response: { value: string } | { cancelled: true }
  ): void {
    this.responses.push({ requestId, response })
  }

  onMessage(listener: RuntimeMessageListener): () => void {
    this.messageListeners.add(listener)
    return () => this.messageListeners.delete(listener)
  }

  onExit(listener: RuntimeExitListener): () => void {
    this.exitListeners.add(listener)
    return () => this.exitListeners.delete(listener)
  }

  emitMessage(message: unknown): void {
    for (const listener of this.messageListeners) listener(message)
  }

  emitExit(error: Error): void {
    for (const listener of this.exitListeners) listener(error)
  }

  dispose(): void {
    this.disposeCalls += 1
  }
}

const documentPath = '/workspace/document.md'
const initialMarkdown = '# Before\n\nBody'
const proposedMarkdown = '# After\n\nBody'

const snapshot = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  handleId: 'handle-1',
  documentId: 'document-1',
  uri: `file://${documentPath}`,
  filePath: documentPath,
  revision: 3,
  contentHash: hashAgentDocument(initialMarkdown),
  dirty: true,
  markdown: initialMarkdown,
  ...overrides
})

const runRequest = (overrides: Partial<AiHostRunRequest> = {}): AiHostRunRequest => ({
  runId: 'run-1',
  conversationId: 'conversation-1',
  config: {
    id: 'pi-config',
    provider: 'pi',
    model: 'test-endpoint/test-model',
    reasoningEffort: 'high'
  },
  messages: [{ role: 'user', content: 'Update the heading.' }],
  mode: 'agent',
  permissionMode: 'full-access',
  workspacePath: '/workspace',
  documentScopeToken: 'scope-token',
  ...overrides
})

const createHarness = (document = snapshot()) => {
  const runtimes: FakePiRuntime[] = []
  const runtimeOptions: PiRpcProcessOptions[] = []
  const scopes: PiAgentDocumentScopes = {
    getScopedFilePath: vi.fn(() => typeof document.filePath === 'string' ? document.filePath : undefined),
    readDocument: vi.fn(async() => document),
    editDocument: vi.fn(async() => ({
      ...document,
      revision: 4,
      contentHash: hashAgentDocument(proposedMarkdown)
    })),
    replaceDocument: vi.fn(async() => ({
      ...document,
      revision: 4,
      contentHash: hashAgentDocument(proposedMarkdown)
    }))
  }
  const settingsRoot = mkdtempSync(join(tmpdir(), 'annotamd-pi-host-'))
  const settingsPath = join(settingsRoot, 'pi-provider.json')
  const keychain = new Map([['pi-provider:test-endpoint', 'test-key']])
  writeFileSync(settingsPath, JSON.stringify({
    name: 'Test endpoint',
    kind: 'openai',
    baseUrl: 'https://api.example.com/v1',
    model: 'test-model'
  }))
  const readDocumentComments = vi.fn<(path: string) => AnnotaMDCommentDocument | null>(() => null)
  const host = new PiAgentHost({
    documentScopes: scopes,
    readDocumentComments,
    adapterPath: '/app/resources/pi-adapter/adapter.mjs',
    providerSettingsPath: () => settingsPath,
    agentDirectory: () => join(settingsRoot, 'agent'),
    secretStore: {
      get: async(id) => keychain.get(id) ?? null,
      set: async() => {},
      delete: async() => {}
    },
    inspectPi: async() => ({
      status: 'ready',
      executablePath: '/opt/bin/pi',
      version: '0.84.3'
    }),
    createEnvironment: async() => ({
      PATH: '/opt/bin',
      ANNOTAMD_AGENT_SCOPE_TOKEN: 'must-not-leak'
    }),
    createRuntime: (options) => {
      runtimeOptions.push(options)
      const runtime = new FakePiRuntime()
      runtimes.push(runtime)
      return runtime
    }
  })
  return { host, scopes, readDocumentComments, runtimes, runtimeOptions, settingsPath, keychain }
}

const extensionRequest = (id: string, envelope: Record<string, unknown>): Record<string, unknown> => ({
  type: 'extension_ui_request',
  id,
  method: 'input',
  title: 'annotamd.bridge.v1',
  placeholder: encodePiBridgeEnvelope(envelope)
})

const decodedResponse = (runtime: FakePiRuntime, index: number): unknown => {
  const response = runtime.responses[index]?.response
  if (!response || !('value' in response)) throw new Error(`Missing bridge response ${index}`)
  return decodePiBridgeEnvelope(response.value)
}

describe('PiAgentHost', () => {
  it('pages complete comment threads from the scoped document without using the supplied path', async() => {
    const { host, scopes, readDocumentComments, runtimes } = createHarness()
    const comments = Array.from({ length: 11 }, (_entry, index) => ({
      id: `comment-${index}`,
      filePath: documentPath,
      scope: 'selection' as const,
      quote: 'Body',
      body: `Local comment ${index}`,
      resolved: index === 10,
      createdAt: index,
      updatedAt: index + 1,
      replies: [{ id: `reply-${index}`, author: 'agent' as const, body: `Agent reply ${index}`, createdAt: index + 1 }]
    }))
    const document = { documentId: 'comment-document', filePath: documentPath, revision: 7, comments }
    readDocumentComments.mockReturnValue(document)
    const events: AiHostEvent[] = []
    const result = host.run(runRequest({ permissionMode: 'request' }), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!
    const requestPage = (offset: number, revision?: number) => runtime.emitMessage(extensionRequest(
      'comment-page',
      { v: 1, kind: 'read-comments', sessionId: 'session-1', offset, revision, path: '/other.md' }
    ))

    requestPage(0)
    expect(decodedResponse(runtime, 0)).toEqual({
      v: 1, kind: 'comments', result: { revision: 7, total: 11, comments: comments.slice(0, 10), nextOffset: 10 }
    })
    requestPage(10, 7)
    expect(decodedResponse(runtime, 1)).toMatchObject({ result: { comments: comments.slice(10), nextOffset: null } })

    readDocumentComments.mockReturnValue({ ...document, revision: 8 })
    requestPage(10, 7)
    expect(decodedResponse(runtime, 2)).toEqual({
      v: 1, kind: 'comments', result: { message: 'The comment revision changed or is missing. Read again from offset 0.' }
    })
    expect(scopes.getScopedFilePath).toHaveBeenCalledWith('scope-token')
    expect(readDocumentComments.mock.calls).toEqual([[documentPath], [documentPath], [documentPath]])
    expect(events.some(event => event.type === 'approval-requested')).toBe(false)
    runtime.emitMessage({ type: 'agent_settled' })
    await result
  })

  it('discovers Pi models without leaking the document scope token to the child', async() => {
    const { host, runtimes, runtimeOptions } = createHarness()

    await expect(host.listModels({ id: 'pi', provider: 'pi' })).resolves.toEqual([
      { id: 'test-endpoint/test-model', displayName: 'Test model', effortLevels: ['off', 'high', 'xhigh'] }
    ])
    expect(runtimeOptions[0]).toMatchObject({ noSession: true })
    expect(runtimeOptions[0]?.environment).not.toHaveProperty('ANNOTAMD_AGENT_SCOPE_TOKEN')
    expect(runtimes[0]?.disposeCalls).toBe(1)
  })

  it('requires an enabled provider, its key, and an enabled model to report readiness', async() => {
    const { host, settingsPath, keychain, runtimeOptions } = createHarness()
    const provider = {
      id: 'test-endpoint',
      name: 'Test endpoint',
      kind: 'openai',
      baseUrl: 'https://api.example.com/v1',
      enabled: true,
      defaultModel: 'old',
      models: [{ id: 'old', enabled: false }, { id: 'org/model', enabled: true }]
    }
    const save = (...providers: typeof provider[]) => {
      writeFileSync(settingsPath, JSON.stringify({ providers, defaultProviderId: provider.id }))
    }
    save(provider)
    await expect(host.getReadiness()).resolves.toMatchObject({
      status: 'ready', modelId: 'test-endpoint/org/model', modelIds: ['test-endpoint/org/model']
    })
    await expect(host.run(runRequest({
      config: { id: 'pi', provider: 'pi', model: 'test-endpoint/old' }
    }), () => {})).rejects.toThrow('The selected model is unavailable')
    expect(runtimeOptions).toHaveLength(0)
    save({ ...provider, models: [{ id: 'old', enabled: false }] })
    await expect(host.getReadiness()).resolves.toMatchObject({
      status: 'missing', setupIssue: 'model', modelIds: []
    })
    keychain.clear()
    save(provider)
    await expect(host.getReadiness()).resolves.toMatchObject({ status: 'needs-auth', setupIssue: 'key' })
    save({ ...provider, enabled: false })
    await expect(host.getReadiness()).resolves.toMatchObject({ status: 'missing', setupIssue: 'provider' })
  })

  it('reports the provider brand separately from the Pi runtime for the model picker', async() => {
    const { host, settingsPath } = createHarness()
    const settings = await readPiSettings(settingsPath)
    await writePiSettings(settingsPath, {
      ...settings,
      providers: settings.providers.map(provider => ({
        ...provider, name: 'My DeepSeek', baseUrl: 'https://api.deepseek.com/v1'
      }))
    })
    await expect(host.getReadiness()).resolves.toMatchObject({
      modelProviders: { 'test-endpoint': { name: 'My DeepSeek', icon: 'deepseek' } }
    })
  })

  it('uses the explicitly configured model-list path and query string', async() => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({
      data: [{ id: 'model-a', effort: { supported_levels: ['low', 'high', 'max', 'none', false] } }]
    }))
    await expect(fetchPiModels({
      id: 'test',
      name: 'Test',
      kind: 'openai',
      baseUrl: 'https://api.example.com/v1',
      modelsUrl: 'https://api.example.com/catalog?scope=team',
      enabled: true,
      models: []
    }, 'test-key', fetch)).resolves.toEqual([{ id: 'model-a', effortLevels: ['low', 'high', 'max'] }])
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://api.example.com/catalog?scope=team', {
      headers: { Accept: 'application/json', Authorization: 'Bearer test-key' }
    })
  })

  it('configures thinking for existing official DeepSeek models and imported model capabilities', () => {
    const deepseek = {
      id: 'renamed-deepseek',
      name: 'DeepSeek account',
      kind: 'openai' as const,
      baseUrl: 'https://api.deepseek.com/v1',
      enabled: true,
      models: [{ id: 'deepseek-flash', enabled: true }, { id: 'deepseek-v4-pro', enabled: true }]
    }
    expect(buildModelsConfig({ providers: [deepseek] })).toMatchObject({
      providers: {
        'renamed-deepseek': {
          models: [
            {
              id: 'deepseek-flash',
              reasoning: true,
              thinkingLevelMap: { low: 'low', medium: null, high: 'high', max: 'max' },
              compat: { thinkingFormat: 'deepseek', supportsReasoningEffort: true }
            },
            { id: 'deepseek-v4-pro', reasoning: true }
          ]
        }
      }
    })
    expect(buildModelsConfig({
      providers: [{
        ...deepseek,
        baseUrl: 'https://proxy.example.com/v1',
        models: [
          { id: 'deepseek-flash', enabled: true },
          { id: 'custom', enabled: true, effortLevels: ['low'] }
        ]
      }]
    })).toMatchObject({
      providers: {
        'renamed-deepseek': {
          models: [
            { id: 'deepseek-flash' },
            { id: 'custom', reasoning: true, thinkingLevelMap: { low: 'low', high: null } }
          ]
        }
      }
    })
  })

  it('keeps a legacy shared key tied to its original provider when a second provider is added', async() => {
    const { host, keychain, settingsPath } = createHarness()
    keychain.clear()
    keychain.set('pi-provider', 'legacy-key')
    const settings = await readPiSettings(settingsPath)
    const other = { ...settings.providers[0]!, id: 'other', name: 'Other', baseUrl: 'https://other.example.com/v1' }
    await writePiSettings(settingsPath, { ...settings, providers: [...settings.providers, other] })
    await expect(host.getReadiness()).resolves.toMatchObject({
      status: 'ready', modelIds: ['test-endpoint/test-model']
    })
  })

  it('routes read/edit through the live Muya scope and accepts the applied proposal immediately', async() => {
    const { host, scopes, runtimes, runtimeOptions } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest(), event => events.push(event))
    await vi.waitFor(() => expect(runtimes).toHaveLength(1))
    const runtime = runtimes[0]!
    await vi.waitFor(() => expect(runtime.prompts).toHaveLength(1))

    expect(runtimeOptions[0]).toMatchObject({
      // The runtime now always targets the endpoint configured in AnnotaMD.
      model: 'test-endpoint/test-model',
      thinkingLevel: 'high',
      sessionFile: expect.stringMatching(/\.jsonl$/)
    })
    expect(runtime.prompts[0]).toContain('Shell, grep, find, ls, and direct filesystem writes are unavailable.')
    runtime.emitMessage(extensionRequest('snapshot-1', {
      v: 1,
      kind: 'snapshot',
      sessionId: 'session-1',
      toolCallId: 'tool-1',
      toolName: 'edit',
      path: 'document.md'
    }))
    await vi.waitFor(() => expect(runtime.responses).toHaveLength(1))
    expect(decodedResponse(runtime, 0)).toEqual({
      v: 1,
      kind: 'snapshot',
      handled: true,
      documentHandleId: 'handle-1',
      documentId: 'document-1',
      filePath: documentPath,
      content: initialMarkdown,
      contentHash: hashAgentDocument(initialMarkdown)
    })

    runtime.emitMessage(extensionRequest('proposal-1', {
      v: 1,
      kind: 'proposal',
      proposalId: 'proposal-1',
      sessionId: 'session-1',
      toolCallId: 'tool-1',
      toolName: 'edit',
      path: 'document.md',
      documentHandleId: 'handle-1',
      documentId: 'document-1',
      filePath: documentPath,
      baseHash: hashAgentDocument(initialMarkdown),
      originalContent: initialMarkdown,
      proposedContent: proposedMarkdown,
      proposedHash: hashAgentDocument(proposedMarkdown)
    }))
    await vi.waitFor(() => expect(runtime.responses).toHaveLength(2))
    expect(scopes.editDocument).toHaveBeenCalledWith('scope-token', {
      handleId: 'handle-1',
      expectedRevision: 3,
      expectedHash: hashAgentDocument(initialMarkdown),
      edits: [{ oldText: initialMarkdown, newText: proposedMarkdown }]
    })
    expect(decodedResponse(runtime, 1)).toEqual({
      v: 1,
      kind: 'decision',
      proposalId: 'proposal-1',
      decision: 'accepted',
      appliedHash: hashAgentDocument(proposedMarkdown)
    })

    runtime.emitMessage({
      type: 'message_update',
      message: { role: 'assistant' },
      assistantMessageEvent: { type: 'thinking_delta', delta: 'Checking. ' }
    })
    runtime.emitMessage({
      type: 'tool_execution_start',
      toolCallId: 'tool-1',
      toolName: 'edit',
      args: { path: 'document.md' }
    })
    runtime.emitMessage({
      type: 'tool_execution_end',
      toolCallId: 'tool-1',
      toolName: 'edit',
      result: { content: [{ type: 'text', text: 'Done' }] },
      isError: false
    })
    runtime.emitMessage({
      type: 'message_update',
      message: { role: 'assistant' },
      assistantMessageEvent: { type: 'text_delta', delta: 'Updated.' }
    })
    runtime.emitMessage({
      type: 'message_end',
      message: { role: 'assistant', usage: { input: 12, outputTokens: 4 } }
    })
    runtime.emitMessage({ type: 'agent_settled' })

    await expect(result).resolves.toBe('Updated.')
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'run-started' }),
      expect.objectContaining({ type: 'reasoning-delta', delta: 'Checking. ' }),
      expect.objectContaining({ type: 'tool-started', toolCallId: 'tool-1' }),
      expect.objectContaining({ type: 'tool-finished', toolCallId: 'tool-1', isError: false }),
      expect.objectContaining({ type: 'text-delta', delta: 'Updated.' }),
      expect.objectContaining({ type: 'run-finished', inputTokens: 12, outputTokens: 4 })
    ]))
  })

  it('routes write proposals to replaceDocument', async() => {
    const { host, scopes, runtimes } = createHarness()
    const result = host.run(runRequest(), () => {})
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!

    runtime.emitMessage(extensionRequest('proposal-write', {
      v: 1,
      kind: 'proposal',
      proposalId: 'proposal-write',
      sessionId: 'session-1',
      toolCallId: 'tool-write',
      toolName: 'write',
      path: 'document.md',
      documentHandleId: 'handle-1',
      documentId: 'document-1',
      filePath: documentPath,
      baseHash: hashAgentDocument(initialMarkdown),
      originalContent: initialMarkdown,
      proposedContent: proposedMarkdown,
      proposedHash: hashAgentDocument(proposedMarkdown)
    }))
    await vi.waitFor(() => expect(scopes.replaceDocument).toHaveBeenCalledTimes(1))
    expect(scopes.replaceDocument).toHaveBeenCalledWith('scope-token', {
      handleId: 'handle-1',
      expectedRevision: 3,
      expectedHash: hashAgentDocument(initialMarkdown),
      markdown: proposedMarkdown
    })
    runtime.emitMessage({ type: 'agent_settled' })
    await expect(result).resolves.toBe('')
  })

  it('pauses Pi document changes until the user approves them', async() => {
    const { host, scopes, runtimes } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest({ permissionMode: 'request' }), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!

    runtime.emitMessage(extensionRequest('proposal-approval', {
      v: 1,
      kind: 'proposal',
      proposalId: 'proposal-approval',
      sessionId: 'session-1',
      toolCallId: 'tool-edit',
      toolName: 'edit',
      path: 'document.md',
      documentHandleId: 'handle-1',
      documentId: 'document-1',
      filePath: documentPath,
      baseHash: hashAgentDocument(initialMarkdown),
      originalContent: initialMarkdown,
      proposedContent: proposedMarkdown,
      proposedHash: hashAgentDocument(proposedMarkdown)
    }))

    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({
      type: 'approval-requested',
      approvalId: 'run-1:pi:proposal-approval',
      provider: 'pi',
      kind: 'edit',
      options: ['allow-once', 'deny']
    })))
    expect(scopes.editDocument).not.toHaveBeenCalled()
    await expect(host.resolveApproval('run-1', 'run-1:pi:proposal-approval', 'allow-once')).resolves.toBe(true)
    await vi.waitFor(() => expect(scopes.editDocument).toHaveBeenCalledTimes(1))
    expect(decodedResponse(runtime, 0)).toMatchObject({
      kind: 'decision',
      proposalId: 'proposal-approval',
      decision: 'accepted'
    })

    runtime.emitMessage({ type: 'agent_settled' })
    await expect(result).resolves.toBe('')
  })

  it('returns a rejected Pi decision without mutating the document', async() => {
    const { host, scopes, runtimes } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest({ permissionMode: 'request' }), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!

    runtime.emitMessage(extensionRequest('proposal-denied', {
      v: 1,
      kind: 'proposal',
      proposalId: 'proposal-denied',
      sessionId: 'session-1',
      toolCallId: 'tool-edit',
      toolName: 'edit',
      path: 'document.md',
      documentHandleId: 'handle-1',
      documentId: 'document-1',
      filePath: documentPath,
      baseHash: hashAgentDocument(initialMarkdown),
      originalContent: initialMarkdown,
      proposedContent: proposedMarkdown,
      proposedHash: hashAgentDocument(proposedMarkdown)
    }))

    await vi.waitFor(() => expect(events.some(event => event.type === 'approval-requested')).toBe(true))
    await expect(host.resolveApproval('run-1', 'run-1:pi:proposal-denied', 'deny')).resolves.toBe(true)
    await vi.waitFor(() => expect(runtime.responses).toHaveLength(1))
    expect(scopes.editDocument).not.toHaveBeenCalled()
    expect(decodedResponse(runtime, 0)).toEqual({
      v: 1,
      kind: 'decision',
      proposalId: 'proposal-denied',
      decision: 'rejected'
    })

    runtime.emitMessage({ type: 'agent_settled' })
    await expect(result).resolves.toBe('')
  })

  it('pauses Pi bash tool calls and forwards the user decision to the adapter', async() => {
    const { host, runtimes } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest({ permissionMode: 'request' }), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!

    runtime.emitMessage(extensionRequest('approval-bash', {
      v: 1,
      kind: 'approval',
      sessionId: 'session-1',
      toolCallId: 'tool-bash',
      toolName: 'bash',
      input: { command: 'npm test' }
    }))

    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({
      type: 'approval-requested',
      approvalId: 'run-1:pi-tool:tool-bash',
      provider: 'pi',
      kind: 'bash',
      command: 'npm test'
    })))
    await expect(host.resolveApproval('run-1', 'run-1:pi-tool:tool-bash', 'deny')).resolves.toBe(true)
    await vi.waitFor(() => expect(runtime.responses).toHaveLength(1))
    expect(decodedResponse(runtime, 0)).toEqual({
      v: 1,
      kind: 'approval-decision',
      decision: 'rejected'
    })

    runtime.emitMessage({ type: 'agent_settled' })
    await expect(result).resolves.toBe('')
  })

  it('fails clearly when Pi adapter v1 cannot address an unsaved virtual document', async() => {
    const unsaved = snapshot({ uri: 'annotamd://untitled/1', filePath: undefined })
    const { host, runtimes } = createHarness(unsaved)
    const result = host.run(runRequest(), () => {})
    const rejection = expect(result).rejects.toThrow(
      'Save the current document before using Pi read, edit, or write tools.'
    )
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!

    runtime.emitMessage(extensionRequest('snapshot-unsaved', {
      v: 1,
      kind: 'snapshot',
      sessionId: 'session-1',
      toolCallId: 'tool-1',
      toolName: 'read',
      path: 'document.md'
    }))
    await vi.waitFor(() => expect(runtime.responses).toHaveLength(1))
    expect(runtime.responses[0]).toEqual({
      requestId: 'snapshot-unsaved',
      response: { cancelled: true }
    })
    await rejection
  })

  it('aborts and reports stopped runs', async() => {
    const { host, runtimes } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest(), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))

    await expect(host.stop('run-1')).resolves.toBe(true)
    await expect(result).rejects.toBeInstanceOf(AiRunStoppedError)
    expect(runtimes[0]?.abortCalls).toBe(1)
    expect(events).toContainEqual({ type: 'run-stopped', runId: 'run-1' })
  })

  it('runs a selection without a document scope and aborts with the request', async() => {
    const { host, scopes, runtimes, runtimeOptions } = createHarness()
    const controller = new AbortController()
    const result = host.run(runRequest({
      mode: 'selection',
      documentScopeToken: undefined,
      signal: controller.signal
    }), () => {})
    const stopped = expect(result).rejects.toBeInstanceOf(AiRunStoppedError)
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toEqual(['Update the heading.']))
    expect(runtimeOptions[0]).toMatchObject({ noSession: true, noTools: true })
    expect(scopes.readDocument).not.toHaveBeenCalled()
    controller.abort()
    await stopped
    expect(runtimes[0]?.abortCalls).toBe(1)
    expect(runtimes[0]?.disposeCalls).toBe(1)
  })

  it('seeds legacy messages once and resumes the same Pi file with only the current prompt', async() => {
    const { host, runtimes, runtimeOptions } = createHarness()
    const loadLegacyHistory = vi.fn(() => [
      { role: 'user' as const, content: 'Legacy question' },
      { role: 'assistant' as const, content: 'Legacy answer' }
    ])
    const first = host.run(runRequest({ loadLegacyHistory }), () => {})
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const sessionFile = runtimeOptions[0]?.sessionFile
    expect(sessionFile).toBeTruthy()
    const entries = readFileSync(sessionFile!, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    expect(entries).toMatchObject([
      { type: 'session', version: 3 },
      { message: { role: 'user', content: [{ text: 'Legacy question' }] } },
      { parentId: entries[1].id, message: { role: 'assistant', content: [{ text: 'Legacy answer' }] } }
    ])
    expect(runtimes[0]?.prompts[0]).not.toContain('Legacy question')
    expect(runtimes[0]?.autoCompactionSettings).toEqual([true])
    runtimes[0]!.emitMessage({ type: 'agent_settled' })
    await first

    const second = host.run(runRequest({ runId: 'run-2', loadLegacyHistory }), () => {})
    await vi.waitFor(() => expect(runtimes[1]?.prompts).toHaveLength(1))
    expect(runtimeOptions[1]?.sessionFile).toBe(sessionFile)
    expect(loadLegacyHistory).toHaveBeenCalledTimes(1)
    runtimes[1]!.emitMessage({ type: 'agent_settled' })
    await second

    await host.deleteConversation('conversation-1')
    expect(existsSync(sessionFile!)).toBe(false)
  })

  it('waits through a recoverable provider overflow and lets Pi finish the same turn', async() => {
    const { host, runtimes } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest(), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!
    runtime.emitMessage({
      type: 'message_end',
      message: {
        role: 'assistant', stopReason: 'error', errorMessage: 'context_length_exceeded'
      }
    })
    runtime.emitMessage({ type: 'agent_end', willRetry: true })
    runtime.emitMessage({ type: 'compaction_start', reason: 'overflow' })
    runtime.emitMessage({ type: 'compaction_end', reason: 'overflow', willRetry: true, result: {} })
    runtime.emitMessage({
      type: 'message_end',
      message: {
        role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Recovered answer' }]
      }
    })
    runtime.emitMessage({ type: 'agent_settled' })
    await expect(result).resolves.toBe('Recovered answer')
    expect(runtime.prompts).toHaveLength(1)
    expect(events.filter(event => event.type === 'context-compaction')).toEqual([
      { type: 'context-compaction', runId: 'run-1', active: true },
      { type: 'context-compaction', runId: 'run-1', active: false }
    ])
    expect(events.some(event => event.type === 'run-error')).toBe(false)
  })

  it('reports a failed native compaction only after Pi settles', async() => {
    const { host, runtimes } = createHarness()
    const result = host.run(runRequest(), () => {})
    const failed = expect(result).rejects.toMatchObject({ issue: 'compactionFailed' })
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!
    runtime.emitMessage({
      type: 'message_end',
      message: {
        role: 'assistant', stopReason: 'error', errorMessage: 'context_length_exceeded'
      }
    })
    runtime.emitMessage({ type: 'compaction_start', reason: 'overflow' })
    runtime.emitMessage({ type: 'compaction_end', reason: 'overflow', errorMessage: 'Summary request failed' })
    expect(runtime.disposeCalls).toBe(0)
    runtime.emitMessage({ type: 'agent_settled' })
    await failed
  })

  it('classifies terminal overflow and explicitly disables compression for a selection', async() => {
    const { host, runtimes, runtimeOptions } = createHarness()
    const result = host.run(runRequest({ mode: 'selection', documentScopeToken: undefined }), () => {})
    const failed = expect(result).rejects.toMatchObject({ issue: 'overflow' })
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    const runtime = runtimes[0]!
    expect(runtime.autoCompactionSettings).toEqual([false])
    expect(runtimeOptions[0]).toMatchObject({ noSession: true, noTools: true })
    expect(runtimeOptions[0]?.sessionFile).toBeUndefined()
    runtime.emitMessage({
      type: 'message_end',
      message: {
        role: 'assistant', stopReason: 'error', errorMessage: 'maximum context length is 128000 tokens'
      }
    })
    runtime.emitMessage({ type: 'agent_settled' })
    await failed
  })

  it('maps Pi process failures to run-error and requires document scope for conversations', async() => {
    const { host, runtimes } = createHarness()
    const events: AiHostEvent[] = []
    const result = host.run(runRequest(), event => events.push(event))
    await vi.waitFor(() => expect(runtimes[0]?.prompts).toHaveLength(1))
    runtimes[0]!.emitExit(new Error('Pi exited unexpectedly'))

    await expect(result).rejects.toThrow('Pi exited unexpectedly')
    expect(events).toContainEqual({
      type: 'run-error',
      runId: 'run-1',
      code: 'PI_AGENT_ERROR',
      message: 'Pi exited unexpectedly'
    })

    await expect(host.run(runRequest({ documentScopeToken: undefined }), () => {})).rejects.toThrow(
      'Pi Agent requires an AnnotaMD document scope token.'
    )
    expect(runtimes).toHaveLength(1)
  })
})

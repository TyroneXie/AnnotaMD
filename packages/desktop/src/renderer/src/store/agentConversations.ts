import { defineStore } from 'pinia'
import { useAiSettingsStore } from './aiSettings'
import type {
  AiApprovalDecision,
  AiApprovalRequest,
  AiChangeSet,
  AiChangeSetResolveRequest,
  AiContextIssue,
  AiConversation,
  AiConversationContents,
  AiConversationCreateRequest,
  AiMessage,
  AiReadiness,
  AiRetryRequest,
  AiSendRequest,
  AiWorkspaceEvent,
  AiWorkspaceSnapshot
} from '@shared/types/aiWorkspace'

const sortConversations = (items: AiConversation[]): AiConversation[] => (
  [...items].sort((left, right) => right.updatedAt - left.updatedAt)
)

export const useAgentConversationsStore = defineStore('agentConversations', {
  state: () => ({
    items: [] as AiConversation[],
    documentUri: undefined as string | null | undefined,
    documentView: 0,
    activeId: '',
    messages: [] as AiMessage[],
    changeSets: [] as AiChangeSet[],
    pendingApprovals: [] as AiApprovalRequest[],
    readiness: { status: 'initializing' } as AiReadiness,
    running: false,
    activeTurnId: '',
    initialized: false,
    loading: false,
    error: '',
    contextIssue: undefined as AiContextIssue | undefined,
    compactingConversations: new Set<string>(),
    changeSetResolvingId: '',
    changeSetErrors: {} as Record<string, string>,
    eventsSubscribed: false,
    stopEvents: undefined as (() => void) | undefined
  }),

  getters: {
    activeConversation(state): AiConversation | undefined {
      return state.items.find(conversation => conversation.id === state.activeId)
    },
    compacting(state): boolean {
      return state.compactingConversations.has(state.activeId)
    },
    activeMessages(state): AiMessage[] {
      return state.messages
    }
  },

  actions: {
    upsertConversation(conversation: AiConversation): void {
      const index = this.items.findIndex(item => item.id === conversation.id)
      if (index === -1) this.items.push(conversation)
      else this.items.splice(index, 1, conversation)
      this.items = sortConversations(this.items)
    },

    clearError(): void {
      this.error = ''
      this.contextIssue = undefined
    },

    showConversation(id: string, contents: AiConversationContents): void {
      this.activeId = id
      this.messages = contents.messages
      this.changeSets = contents.changeSets
      this.pendingApprovals = contents.pendingApprovals ?? []
      this.activeTurnId = contents.activeTurnId ?? ''
      this.running = Boolean(this.activeTurnId || this.activeConversation?.status === 'running')
      this.clearError()
    },

    applySnapshot(snapshot: AiWorkspaceSnapshot): void {
      this.compactingConversations = new Set(snapshot.compactingConversationIds)
      this.readiness = snapshot.readiness
      useAiSettingsStore().applyAgentReadiness(snapshot.readiness, snapshot.configs)
      this.items = sortConversations(snapshot.conversations)
      this.showConversation(snapshot.activeConversationId ?? '', snapshot)
      this.running = snapshot.running
    },

    subscribeToEvents(): void {
      if (this.eventsSubscribed) return
      this.eventsSubscribed = true
      this.stopEvents = window.electron.ipcRenderer.on(
        'annotamd::ai::event',
        (_event, event) => this.applyEvent(event)
      )
    },

    applyEvent(event: AiWorkspaceEvent): void {
      switch (event.type) {
        case 'snapshot':
          this.applySnapshot(event.snapshot)
          return
        case 'readiness':
          if (event.configs) {
            useAiSettingsStore().applyAgentReadiness(event.readiness, event.configs, true)
          }
          this.readiness = event.readiness
          return
        case 'conversation-created':
        case 'conversation-updated':
          this.upsertConversation(event.conversation)
          if (event.conversation.id === this.activeId) {
            this.running = event.conversation.status === 'running'
          }
          return
        case 'conversation-deleted':
          this.compactingConversations.delete(event.conversationId)
          this.items = this.items.filter(conversation => conversation.id !== event.conversationId)
          if (this.activeId === event.conversationId) {
            this.showConversation('', { messages: [], changeSets: [] })
          }
          return
        case 'conversation-selected':
          if (event.documentUri !== undefined && this.documentUri !== undefined &&
            event.documentUri !== this.documentUri) return
          this.showConversation(event.conversationId, event)
          return
        case 'turn-started':
          if (event.conversationId !== this.activeId) return
          this.running = true
          this.activeTurnId = event.turnId
          this.clearError()
          return
        case 'context-compaction':
          if (event.active) this.compactingConversations.add(event.conversationId)
          else this.compactingConversations.delete(event.conversationId)
          return
        case 'message': {
          if (event.conversationId !== this.activeId) return
          const index = this.messages.findIndex(message => message.id === event.message.id)
          if (index === -1) this.messages.push(event.message)
          else this.messages.splice(index, 1, event.message)
          return
        }
        case 'message-delta': {
          if (event.conversationId !== this.activeId) return
          const index = this.messages.findIndex(message => message.id === event.messageId)
          if (index === -1) {
            this.messages.push({
              id: event.messageId,
              conversationId: event.conversationId,
              role: event.role,
              content: event.delta,
              status: 'streaming',
              createdAt: Date.now(),
              ...(event.toolName ? { toolName: event.toolName } : {})
            })
          } else {
            const message = this.messages[index]!
            this.messages.splice(index, 1, {
              ...message,
              content: `${message.content}${event.delta}`,
              status: 'streaming'
            })
          }
          return
        }
        case 'change-set': {
          if (event.conversationId !== this.activeId) return
          const index = this.changeSets.findIndex(changeSet => changeSet.id === event.changeSet.id)
          if (index === -1) this.changeSets.push(event.changeSet)
          else this.changeSets.splice(index, 1, event.changeSet)
          return
        }
        case 'tool':
          return
        case 'approval-requested':
          if (event.approval.conversationId !== this.activeId) return
          this.pendingApprovals = [
            ...this.pendingApprovals.filter(item => item.id !== event.approval.id),
            event.approval
          ]
          return
        case 'approval-resolved':
          this.pendingApprovals = this.pendingApprovals.filter(item => item.id !== event.approvalId)
          return
        case 'turn-finished':
          this.compactingConversations.delete(event.conversationId)
          if (event.conversationId !== this.activeId) return
          this.running = false
          this.activeTurnId = ''
          this.messages = this.messages.map(message => (
            message.status === 'streaming' ? { ...message, status: 'complete' } : message
          ))
          this.pendingApprovals = []
          return
        case 'turn-error':
          this.compactingConversations.delete(event.conversationId)
          if (event.conversationId !== this.activeId) return
          this.running = false
          this.activeTurnId = ''
          this.error = event.message
          this.contextIssue = event.contextIssue
          this.messages = this.messages.map(message => (
            message.status === 'streaming' ? { ...message, status: 'failed' } : message
          ))
          this.pendingApprovals = []
      }
    },

    async openDocument(documentUri: string | null): Promise<void> {
      if (documentUri === this.documentUri) return
      this.documentUri = documentUri
      this.documentView += 1
      this.initialized = false
      this.loading = false
      this.showConversation('', { messages: [], changeSets: [] })
      await this.initialize()
    },

    async initialize(force = false): Promise<void> {
      if (this.loading || (this.initialized && !force)) return
      const view = this.documentView
      const selectedId = this.activeId
      this.subscribeToEvents()
      this.loading = true
      this.clearError()
      try {
        const snapshot = await window.electron.ipcRenderer.invoke(
          'annotamd::ai::snapshot',
          this.documentUri === undefined
            ? undefined
            : {
              documentUri: this.documentUri,
              ...(this.initialized ? { conversationId: selectedId } : {})
            }
        )
        if (view !== this.documentView) return
        if (selectedId === this.activeId) this.applySnapshot(snapshot)
        this.initialized = true
      } catch (error) {
        if (view !== this.documentView) return
        this.error = error instanceof Error ? error.message : String(error)
        this.readiness = { status: 'error', message: this.error }
      } finally {
        if (view === this.documentView) this.loading = false
      }
    },

    async create(request: AiConversationCreateRequest): Promise<AiConversation> {
      const view = this.documentView
      this.clearError()
      const conversation = await window.electron.ipcRenderer.invoke(
        'annotamd::ai::conversations:create',
        { ...request, ...(this.documentUri ? { documentUri: this.documentUri } : {}) }
      )
      this.upsertConversation(conversation)
      if (view === this.documentView && this.activeId !== conversation.id) {
        this.showConversation(conversation.id, { messages: [], changeSets: [] })
      }
      return conversation
    },

    async select(id: string, force = false): Promise<void> {
      if (!force && id === this.activeId) return
      const view = this.documentView
      this.loading = true
      this.clearError()
      try {
        const contents = await window.electron.ipcRenderer.invoke(
          'annotamd::ai::conversations:select',
          id,
          ...(this.documentUri === undefined ? [] : [this.documentUri] as const)
        )
        if (view === this.documentView) this.showConversation(id, contents)
      } catch (error) {
        if (view === this.documentView) this.error = error instanceof Error ? error.message : String(error)
      } finally {
        if (view === this.documentView) this.loading = false
      }
    },

    async delete(id: string): Promise<void> {
      this.clearError()
      try {
        if (!await window.electron.ipcRenderer.invoke('annotamd::ai::conversations:delete', id)) return
        this.items = this.items.filter(conversation => conversation.id !== id)
        if (this.activeId !== id) return
        this.showConversation('', { messages: [], changeSets: [] })
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error)
      }
    },

    async rename(id: string, title: string): Promise<AiConversation | undefined> {
      const normalizedTitle = title.replace(/\s+/g, ' ').trim()
      if (!normalizedTitle) return undefined
      this.clearError()
      try {
        const conversation = await window.electron.ipcRenderer.invoke(
          'annotamd::ai::conversations:rename',
          { conversationId: id, title: normalizedTitle }
        )
        this.upsertConversation(conversation)
        return conversation
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error)
        return undefined
      }
    },

    async send(request: AiSendRequest): Promise<void> {
      const view = this.documentView
      this.clearError()
      try {
        const result = await window.electron.ipcRenderer.invoke('annotamd::ai::send', request)
        if (view === this.documentView && this.documentUri === undefined) {
          this.activeId = result.conversationId
          this.activeTurnId = result.turnId
          this.running = true
        }
      } catch (error) {
        if (view === this.documentView) this.error = error instanceof Error ? error.message : String(error)
        throw error
      }
    },

    async stopConversation(id: string): Promise<void> {
      const conversation = this.items.find(item => item.id === id)
      const isActiveTurn = id === this.activeId && this.running
      if (!conversation || (!isActiveTurn && conversation.status !== 'running')) return
      await window.electron.ipcRenderer.invoke('annotamd::ai::stop', {
        conversationId: id
      })
    },

    async stop(): Promise<void> {
      if (!this.activeId || !this.running) return
      await this.stopConversation(this.activeId)
    },

    async resolveApproval(approvalId: string, decision: AiApprovalDecision): Promise<boolean> {
      const approval = this.pendingApprovals.find(item => item.id === approvalId)
      if (!approval) return false
      try {
        return await window.electron.ipcRenderer.invoke('annotamd::ai::approvals:resolve', {
          conversationId: approval.conversationId,
          runId: approval.runId,
          approvalId,
          decision
        })
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error)
        return false
      }
    },

    async retry(request: AiRetryRequest): Promise<void> {
      const view = this.documentView
      this.clearError()
      try {
        const result = await window.electron.ipcRenderer.invoke('annotamd::ai::retry', request)
        if (view === this.documentView && this.documentUri === undefined) {
          this.activeId = result.conversationId
          this.activeTurnId = result.turnId
          this.running = true
        }
      } catch (error) {
        if (view === this.documentView) this.error = error instanceof Error ? error.message : String(error)
        throw error
      }
    },

    async resolveChangeSet(request: AiChangeSetResolveRequest): Promise<void> {
      this.changeSetResolvingId = request.changeSetId
      delete this.changeSetErrors[request.changeSetId]
      try {
        const result = await window.electron.ipcRenderer.invoke(
          'annotamd::ai::change-sets:resolve',
          request
        )
        if (this.activeId !== result.changeSet.conversationId) return
        const index = this.changeSets.findIndex(changeSet => changeSet.id === result.changeSet.id)
        if (index === -1) this.changeSets.push(result.changeSet)
        else this.changeSets.splice(index, 1, result.changeSet)
      } catch (error) {
        this.changeSetErrors[request.changeSetId] = error instanceof Error
          ? error.message
          : String(error)
      } finally {
        if (this.changeSetResolvingId === request.changeSetId) this.changeSetResolvingId = ''
      }
    }
  }
})

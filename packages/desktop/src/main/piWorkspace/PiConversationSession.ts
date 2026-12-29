import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import writeFileAtomic from 'write-file-atomic'
import type { AiHostMessage } from '../ai/AiHost'

export const piConversationSessionPath = (agentDirectory: string, conversationId: string): string => (
  join(agentDirectory, 'annotamd-conversations', createHash('sha256').update(conversationId).digest('hex') + '.jsonl')
)

// Seed Pi's v3 session format once. Pi owns every subsequent message, tool result
// and compaction entry. The app's complete chat history stays in AiStore.
export const preparePiConversationSession = async(
  file: string,
  workspacePath: string,
  model: { provider: string; model: string; api: string },
  loadHistory?: () => AiHostMessage[]
): Promise<void> => {
  try {
    await access(file)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  const timestamp = new Date().toISOString()
  const lines = [JSON.stringify({
    type: 'session', version: 3, id: randomUUID(), timestamp, cwd: workspacePath
  })]
  let parentId: string | null = null
  for (const { role, content } of loadHistory?.() ?? []) {
    if (role === 'system') continue
    const id = randomUUID()
    const message = { role, content: [{ type: 'text', text: content }], timestamp: Date.parse(timestamp) }
    lines.push(JSON.stringify({
      type: 'message',
      id,
      parentId,
      timestamp,
      message: role === 'assistant'
        ? {
          ...message,
          ...model,
          stopReason: 'stop',
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
          }
        }
        : message
    }))
    parentId = id
  }
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await writeFileAtomic(file, lines.join('\n') + '\n', { mode: 0o600 })
}

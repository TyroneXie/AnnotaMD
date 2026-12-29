import { buildAgentDocumentDiff } from './agentDocumentTransaction'

export interface HistoryChange {
  start: number
  end: number
  line: number
  replacement: string
}

// Offsets refer to the exact previewed editor text, including newlines.
export function historyChanges(current: string, previous: string): HistoryChange[] {
  if (current === previous) return []
  const changes: HistoryChange[] = []
  let offset = 0
  let lineNumber = 1
  let change: HistoryChange | undefined
  for (const line of buildAgentDocumentDiff(previous, current).lines) {
    if (line.kind === 'context') {
      change = undefined
    } else {
      if (!change) {
        change = { start: offset, end: offset, line: lineNumber, replacement: '' }
        changes.push(change)
      }
      if (line.kind === 'deletion') change.replacement += line.text
      else change.end += line.text.length
    }
    if (line.kind !== 'deletion') {
      offset += line.text.length
      lineNumber++
    }
  }
  return changes
}

export function applyHistoryChange(current: string, change: HistoryChange): string {
  return current.slice(0, change.start) + change.replacement + current.slice(change.end)
}

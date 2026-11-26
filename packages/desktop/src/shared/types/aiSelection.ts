export interface AiSelectionContext {
  documentName: string
  blockPath: string
  startOffset: number
  endOffset: number
  selectedText: string
  selectedMarkdown: string
  before: string
  after: string
}

/** One earlier question/answer pair from the same Ask AI card. */
export interface AiSelectionTurn {
  instruction: string
  answer: string
}

export interface AiSelectionRequest {
  requestId: string
  instruction: string
  context: AiSelectionContext
  modelId?: string
  /** Earlier turns of this card, oldest first, so a follow-up keeps context. */
  history?: readonly AiSelectionTurn[]
}

export type AiSelectionResult =
  | { kind: 'answer'; text: string }
  | { kind: 'replacement'; text: string; replacementMarkdown: string }
  | { kind: 'context-overflow' }

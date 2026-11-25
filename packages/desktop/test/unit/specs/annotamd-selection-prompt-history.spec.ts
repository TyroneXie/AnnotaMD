import { describe, expect, it } from 'vitest'
import { selectionPrompt } from '../../../src/main/ai/selectionPrompt'
import type { AiSelectionRequest } from '@shared/types/aiSelection'

// The card is a conversation about one selection: follow-up questions keep the
// earlier turns as context. The transcript is bounded because the selection
// assistant has no compaction of its own — an unbounded history would grow past
// the model context window.

const context = {
  documentName: 'note.md',
  blockPath: '1/text',
  startOffset: 0,
  endOffset: 6,
  selectedText: 'Hermes',
  selectedMarkdown: 'Hermes',
  before: '',
  after: ''
}

const request = (history?: AiSelectionRequest['history']): AiSelectionRequest => ({
  requestId: 'r1',
  instruction: 'And then?',
  context,
  history
})

describe('selectionPrompt history', () => {
  it('omits the history section when the card has no earlier turns', () => {
    const prompt = selectionPrompt(request())
    expect(prompt).not.toContain('Earlier turns')
    expect(prompt).toContain('"instruction":"And then?"')
  })

  it('keeps earlier questions and answers in order', () => {
    const prompt = selectionPrompt(request([
      { instruction: 'What is this?', answer: 'A deploy helper.' },
      { instruction: 'Where is it used?', answer: 'In the sandbox.' }
    ]))
    expect(prompt).toContain('Earlier turns of this conversation')
    expect(prompt.indexOf('What is this?')).toBeLessThan(prompt.indexOf('Where is it used?'))
    expect(prompt).toContain('A deploy helper.')
    expect(prompt).toContain('In the sandbox.')
  })

  it('keeps only the most recent turns', () => {
    const history = Array.from({ length: 10 }, (_, index) => ({
      instruction: `question ${index}`,
      answer: `answer ${index}`
    }))
    const prompt = selectionPrompt(request(history))
    expect(prompt).not.toContain('question 0')
    expect(prompt).toContain('question 9')
  })

  it('drops turns that would exceed the transcript budget', () => {
    const huge = 'x'.repeat(9000)
    const prompt = selectionPrompt(request([{ instruction: huge, answer: huge }]))
    expect(prompt).not.toContain('Earlier turns')
  })
})

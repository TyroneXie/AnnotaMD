import { DatabaseSync } from 'node:sqlite'
import { join, basename } from 'node:path'
import type { MuyaElement } from './editor-elements'
import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { launchWithMarkdown, sendIpcToRenderer } from './helpers'

const selectParagraphText = async(page: Page, paragraphIndex: number, start = 0, end?: number) => {
  await page.evaluate(({ paragraphIndex, start, end }) => {
    const root = document.querySelector('.editor-component') as HTMLElement | null
    const target = root?.querySelectorAll<HTMLElement>('span.mu-paragraph-content')[paragraphIndex]
    if (!root || !target) throw new Error('paragraph text is unavailable')
    const boundaryAt = (rawOffset: number): { node: Text; offset: number } => {
      let remaining = rawOffset
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode() as Text | null
      let last: Text | null = null
      while (node) {
        last = node
        if (remaining <= node.data.length) return { node, offset: remaining }
        remaining -= node.data.length
        node = walker.nextNode() as Text | null
      }
      if (!last) throw new Error('paragraph has no text node')
      return { node: last, offset: last.data.length }
    }
    const begin = boundaryAt(start)
    const finish = boundaryAt(end ?? target.textContent?.length ?? start)
    const muya = (target as MuyaElement).__MUYA_BLOCK__.muya
    muya.domNode.focus({ preventScroll: true })
    const range = document.createRange()
    range.setStart(begin.node, begin.offset)
    range.setEnd(finish.node, finish.offset)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    const liveSelection = muya.editor.selection.getSelection()
    if (!liveSelection) throw new Error('Muya selection is unavailable')
    muya.editor.selection.setSelection(liveSelection.anchor, liveSelection.focus)
    document.dispatchEvent(new Event('selectionchange'))
    target.dispatchEvent(new KeyboardEvent('keyup', {
      key: 'ArrowRight',
      bubbles: true,
      cancelable: true
    }))
  }, { paragraphIndex, start, end })
  await page.waitForTimeout(150)
}

const selectAcrossParagraphs = async(
  page: Page,
  startIndex: number,
  endIndex: number,
  startOffset = 0,
  endOffset?: number
) => {
  await page.evaluate(({ startIndex, endIndex, startOffset, endOffset }) => {
    const root = document.querySelector('.editor-component') as HTMLElement | null
    const paragraphs = root?.querySelectorAll<HTMLElement>('span.mu-paragraph-content')
    const startElement = paragraphs?.[startIndex]
    const endElement = paragraphs?.[endIndex]
    if (!root || !startElement || !endElement) throw new Error('cross-block text is unavailable')
    const startBlock = (startElement as MuyaElement).__MUYA_BLOCK__
    const endBlock = (endElement as MuyaElement).__MUYA_BLOCK__
    const selection = startBlock?.muya?.editor?.selection
    if (!startBlock || !endBlock || !selection) throw new Error('Muya cross-block selection is unavailable')

    root.focus({ preventScroll: true })
    selection.setSelection(
      { offset: startOffset, block: startBlock, path: startBlock.path },
      {
        offset: endOffset ?? endBlock.text.length,
        block: endBlock,
        path: endBlock.path
      }
    )
  }, { startIndex, endIndex, startOffset, endOffset })
  await page.waitForTimeout(150)
}

const addComment = async(
  page: Page,
  paragraphIndex: number,
  body: string,
  expectedCount = 1,
  expectedQuote = '重复文字：需要修正。',
  start = 0,
  end?: number
) => {
  await selectParagraphText(page, paragraphIndex, start, end)
  await page.locator('.mu-format-picker li.annotamd_comment').click()
  const composer = page.locator('.annotamd-composer-card')
  await expect(composer).toBeVisible()
  await expect(composer.locator('blockquote')).toContainText(expectedQuote)
  await composer.locator('textarea').fill(body)
  await composer.locator('.annotamd-composer-actions button:not(.annotamd-send-agent)').click()
  await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(expectedCount)
}

test('keeps the selected text highlighted while the comment composer has focus', async() => {
  const selectedText = '批注输入框聚焦后仍应高亮'
  const { app, page } = await launchWithMarkdown(selectedText)
  try {
    await selectParagraphText(page, 0)
    await page.locator('.mu-format-picker li.annotamd_comment').click()

    const composer = page.locator('.annotamd-composer-card')
    await expect(composer).toBeVisible()
    await expect(composer.locator('textarea')).toBeFocused()
    await expect.poll(async() => page.evaluate(() => {
      const registry = (CSS as unknown as {
        highlights: Map<string, Iterable<Range>>
      }).highlights
      const text = (name: string): string => [...(registry.get(name) ?? [])]
        .map((range) => range.toString())
        .join('')
      return {
        normal: text('annotamd-selection-comment'),
        active: text('annotamd-active-selection-comment')
      }
    })).toEqual({ normal: selectedText, active: selectedText })

    await composer.locator('.annotamd-comment-card-actions button').click()
    await expect(composer).toHaveCount(0)
    await expect.poll(async() => page.evaluate(() => {
      const registry = (CSS as unknown as {
        highlights: Map<string, Iterable<Range>>
      }).highlights
      return registry.has('annotamd-active-selection-comment')
    })).toBe(false)
  } finally {
    await app.close()
  }
})

test('locks a non-empty comment draft to its original selection', async() => {
  const originalText = '最初选中的整段代码内容'
  const laterText = '后来选中的另一段文字'
  const draft = '这条未发送的评论应继续属于最初选区'
  const { app, page } = await launchWithMarkdown(`${originalText}\n\n${laterText}\n`)
  try {
    await selectParagraphText(page, 0)
    await page.locator('.mu-format-picker li.annotamd_comment').click()

    const composer = page.locator('.annotamd-composer-card')
    const textarea = composer.locator('textarea')
    await textarea.fill(draft)
    await selectParagraphText(page, 1)

    await expect(composer.locator('blockquote')).toContainText(originalText)
    await expect(textarea).toHaveValue(draft)
    await expect.poll(async() => page.evaluate(() => {
      const registry = (CSS as unknown as {
        highlights: Map<string, Iterable<Range>>
      }).highlights
      return [...(registry.get('annotamd-active-selection-comment') ?? [])]
        .map((range) => range.toString())
        .join('')
    })).toBe(originalText)

    await textarea.fill('')
    await expect(composer.locator('blockquote')).toContainText(laterText)
  } finally {
    await app.close()
  }
})

test('places the running Agent status beside the thread collapse action', async() => {
  const { app, page } = await launchWithMarkdown('Agent 状态行位置验证。\n')
  try {
    await addComment(page, 0, '第一条评论', 1, 'Agent 状态行位置验证。')
    const card = page.locator('.annotamd-comment-card[data-comment-id]')
    const replyEditor = card.locator('.annotamd-reply-editor textarea')
    await replyEditor.fill('补充回复')
    await card.locator('.annotamd-reply-submit').click()
    await expect(card.locator('.annotamd-thread-toggle')).toContainText(/Collapse|收起/)

    await card.evaluate((element) => {
      const commentId = element.getAttribute('data-comment-id')
      const root = document.querySelector('#app') as (HTMLElement & {
        __vue_app__?: {
          _context?: { provides?: Record<PropertyKey, unknown> }
        }
      }) | null
      const provides = root?.__vue_app__?._context?.provides
      const pinia = provides && Reflect.ownKeys(provides)
        .map((key) => provides[key])
        .find((value) => value && typeof value === 'object' && '_s' in value) as {
          _s?: Map<string, unknown>
        } | undefined
      const agentTurns = pinia?._s?.get('agentTurns') as {
        runningByComment: Record<string, boolean>
      } | undefined
      if (!commentId || !agentTurns) throw new Error('Agent turn store is unavailable')
      agentTurns.runningByComment = {
        ...agentTurns.runningByComment,
        [commentId]: true
      }
    })

    const status = card.locator('.annotamd-agent-turn-status')
    const actionRow = card.locator('.annotamd-comment-action-row')
    await expect(status).toBeVisible()
    await expect(status).toContainText(/Agent (?:is working|处理中)/)
    await expect.poll(async() => {
      const [toggleBox, statusBox, rowBox] = await Promise.all([
        card.locator('.annotamd-thread-toggle').boundingBox(),
        status.boundingBox(),
        actionRow.boundingBox()
      ])
      if (!toggleBox || !statusBox || !rowBox) return false
      const toggleCenter = toggleBox.y + toggleBox.height / 2
      const statusCenter = statusBox.y + statusBox.height / 2
      return Math.abs(toggleCenter - statusCenter) < 1 &&
        statusBox.x + statusBox.width <= rowBox.x + rowBox.width + 1
    }).toBe(true)
  } finally {
    await app.close()
  }
})

test('keeps comment header focused on comment controls', async() => {
  const { app, page } = await launchWithMarkdown('标题栏图标对齐。\n')
  try {
    await addComment(page, 0, '图标对齐 QA', 1, '标题栏图标对齐。')

    await expect(page.locator('.annotamd-resolve-all')).toBeVisible()
    await expect(page.locator('.annotamd-pane-close')).toBeVisible()
    await expect(page.locator('.annotamd-agent-status')).toHaveCount(0)
    await expect(page.locator('.annotamd-send-agent')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('keeps partial edits, removes whole replacements, and permanently resolves comments', async() => {
  const original = 'ANCHOR_TARGET_ABCDE'
  const { app, page, filePath } = await launchWithMarkdown(original)
  try {
    await addComment(page, 0, '锚点行为 QA', 1, original)

    await selectParagraphText(page, 0, 10, 10)
    await page.keyboard.type('X')
    await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(1)
    await expect(page.locator('span.mu-paragraph-content')).toHaveText('ANCHOR_TARXGET_ABCDE')

    await selectParagraphText(page, 0)
    await page.keyboard.type('WHOLE_REPLACEMENT')
    await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(0)
    await expect.poll(async() => page.evaluate(async({ pathname, content }) => {
      const document = await window.electron.ipcRenderer.invoke('annotamd::comments::load', pathname, content)
      return document.comments.length
    }, { pathname: filePath, content: 'WHOLE_REPLACEMENT' })).toBe(0)

    await addComment(page, 0, '已解决删除 QA', 1, 'WHOLE_REPLACEMENT')
    await page.locator(
      '.annotamd-comment-card .annotamd-comment-row > .annotamd-comment-card-actions > button'
    ).click()
    await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(0)
    await expect.poll(async() => page.evaluate(async({ pathname, content }) => {
      const document = await window.electron.ipcRenderer.invoke('annotamd::comments::load', pathname, content)
      return document.comments.length
    }, { pathname: filePath, content: 'WHOLE_REPLACEMENT' })).toBe(0)
  } finally {
    await app.close()
  }
})

test('keeps the draft visible after SQLite rejects a write and retries without duplication', async() => {
  const { app, page, filePath } = await launchWithMarkdown('comment retry')
  try {
    const profile = await app.evaluate(({ app }) => app.getPath('userData'))
    expect(basename(profile)).toMatch(/^annotamd-e2etest-/)
    await page.evaluate(path => window.electron.ipcRenderer.invoke('annotamd::comments::load', path, 'comment retry'), filePath)
    const db = new DatabaseSync(join(profile, 'annotamd.sqlite'))
    try {
      db.exec(`CREATE TRIGGER reject_test_insert BEFORE INSERT ON comments
        BEGIN SELECT RAISE(ABORT, 'test write failed'); END`)
      await addComment(page, 0, 'unsaved draft', 1, 'comment retry')
      const warning = page.locator('.annotamd-comment-pane .comment-save-warning')
      await expect(warning).toBeVisible()
      await expect(page.locator('.annotamd-comment-card')).toContainText('unsaved draft')
      expect(db.prepare('SELECT count(*) AS n FROM comments').get()?.n).toBe(0)
      db.exec('DROP TRIGGER reject_test_insert')
      await warning.getByRole('button').click()
      await expect(warning).toHaveCount(0)
      expect(db.prepare('SELECT body FROM comments').all()).toEqual([{ body: 'unsaved draft' }])
    } finally {
      db.close()
    }
  } finally {
    await app.close()
  }
})

test('batches cached comment-card height changes into one anchored relayout', async() => {
  const { app, page } = await launchWithMarkdown('同一锚点文字。\n')
  try {
    await addComment(page, 0, '第一条', 1, '同一锚点文字。')
    await addComment(page, 0, '第二条', 2, '同一锚点文字。')
    const cards = page.locator('.annotamd-comment-card[data-comment-id]')
    const readSecondTop = () => cards.nth(1).evaluate(
      (card) => Number.parseFloat((card as HTMLElement).style.top)
    )
    await expect.poll(readSecondTop).toBeGreaterThan(0)
    const secondTopBefore = await readSecondTop()

    await cards.nth(0).locator('.annotamd-reply-editor textarea').focus()
    await expect(cards.nth(0).locator('.annotamd-reply-controls')).toBeVisible()

    await expect.poll(async() => {
      return cards.nth(1).evaluate((card) => Number.parseFloat((card as HTMLElement).style.top))
    }).toBeGreaterThan(secondTopBefore)
  } finally {
    await app.close()
  }
})

test('opens a new comment composer after dragging across an existing comment highlight', async() => {
  const text = '允许在已有批注范围内继续创建独立批注。'
  const { app, page } = await launchWithMarkdown(`${text}\n`)
  try {
    await addComment(page, 0, '原有批注', 1, text)

    const paragraph = page.locator('span.mu-paragraph-content').first()
    const box = await paragraph.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + 16, box!.y + box!.height / 2)
    await page.mouse.down()
    await page.mouse.move(box!.x + box!.width - 16, box!.y + box!.height / 2, { steps: 10 })
    await page.mouse.up()

    const toolbarComment = page.locator('.mu-format-picker li.annotamd_comment')
    await expect(toolbarComment).toBeVisible()
    await toolbarComment.click()

    const composer = page.locator('.annotamd-composer-card')
    const savedCard = page.locator(
      '.annotamd-comment-card[data-comment-id]:not(.annotamd-composer-card)'
    )
    await expect(composer).toBeInViewport()
    const [composerBox, savedBox] = await Promise.all([
      composer.boundingBox(),
      savedCard.boundingBox()
    ])
    expect(composerBox).not.toBeNull()
    expect(savedBox).not.toBeNull()
    expect(composerBox!.y).toBeLessThan(savedBox!.y)

    await composer.locator('textarea').fill('覆盖范围的新批注')
    await composer.locator('.annotamd-composer-actions button:not(.annotamd-send-agent)').click()
    await expect(savedCard).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('keeps Agent open when clicking and selecting annotated text', async() => {
  const text = '在 Agent 中选中已有批注文字继续提问。'
  const { app, page } = await launchWithMarkdown(`${text}\n`)
  try {
    await addComment(page, 0, '已有批注', 1, text)
    await page.locator('.sidebar-agent-toggle').click()

    const agentPane = page.locator('.annotamd-agent-workspace')
    const paragraph = page.locator('span.mu-paragraph-content').first()
    await expect(agentPane).toBeVisible()
    await expect(page.locator('.annotamd-comment-pane')).toHaveCount(0)

    await paragraph.click({ position: { x: 24, y: 10 } })
    await expect(agentPane).toBeVisible()
    await expect(page.locator('.annotamd-comment-pane')).toHaveCount(0)

    await selectParagraphText(page, 0)
    await expect(agentPane.getByTestId('ai-selection-context')).toHaveCount(0)
    await page.locator('.mu-format-picker li.annotamd_quote_agent').click()
    await expect(agentPane.getByTestId('ai-selection-context')).toContainText(text)
    await expect(page.locator('.annotamd-comment-pane')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('uses a one-line reply input with cancel, blur, and automatic growth', async() => {
  const { app, page } = await launchWithMarkdown('回复输入框锚点。\n')
  try {
    await addComment(page, 0, '验证回复输入框', 1, '回复输入框锚点。')
    const card = page.locator('.annotamd-comment-card[data-comment-id]')
    const editor = card.locator('.annotamd-reply-editor textarea')
    const controls = card.locator('.annotamd-reply-controls')

    await expect(editor).toHaveAttribute('rows', '1')
    await expect(controls).toHaveCount(0)
    const initialHeight = await editor.evaluate((element) => element.getBoundingClientRect().height)
    await editor.focus()
    await expect(controls).toBeVisible()
    await expect(card.locator('.annotamd-reply-submit')).toBeDisabled()
    await editor.fill('dd')
    await editor.fill('这是一段超过单行宽度的回复内容，用于验证输入框能够随着文字自动增加高度。')
    await expect.poll(
      () => editor.evaluate((element) => element.getBoundingClientRect().height)
    ).toBeGreaterThan(initialHeight)

    await editor.fill(Array.from({ length: 8 }, (_, index) => `第 ${index + 1} 行`).join('\n'))
    await expect.poll(
      () => editor.evaluate((element) => element.getBoundingClientRect().height)
    ).toBeLessThanOrEqual(96)
    await expect(editor).toHaveCSS('overflow-y', 'auto')
    await expect.poll(
      () => editor.evaluate((element) => element.scrollHeight > element.clientHeight)
    ).toBe(true)

    await card.locator('.annotamd-reply-cancel').click()
    await expect(editor).toHaveValue('')
    await expect(controls).toHaveCount(0)
    await expect.poll(
      () => editor.evaluate((element) => element.getBoundingClientRect().height)
    ).toBeLessThanOrEqual(initialHeight + 1)

    await editor.fill('保留的草稿')
    await expect(controls).toBeVisible()
    await page.locator('.annotamd-comment-header').click()
    await expect(controls).toHaveCount(0)
    await expect(editor).toHaveValue('保留的草稿')
  } finally {
    await app.close()
  }
})

test('keeps the document still when focusing the reply input at the bottom of a long thread', async() => {
  const paragraphs = Array.from({ length: 40 }, (_, index) => `长线程定位段落 ${index + 1}。`)
  const { app, page } = await launchWithMarkdown(paragraphs.join('\n\n'))
  try {
    await addComment(page, 4, '长线程根评论', 1, paragraphs[4])
    const card = page.locator('.annotamd-comment-card[data-comment-id]')
    const replyEditor = card.locator('.annotamd-reply-editor textarea')
    const replySubmit = card.locator('.annotamd-reply-submit')
    for (let index = 0; index < 3; index++) {
      await replyEditor.fill(`第 ${index + 1} 条长回复。${'用于撑开评论卡片的内容。'.repeat(24)}`)
      await replySubmit.click()
    }

    await page.waitForTimeout(500)
    const anchor = page.locator('span.mu-paragraph-content').nth(4)
    const editor = page.locator('.editor-component')
    await card.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await page.evaluate(() => {
      const editor = document.querySelector<HTMLElement>('.editor-component')
      const anchor = editor?.querySelectorAll<HTMLElement>('span.mu-paragraph-content')[4]
      if (!editor || !anchor) throw new Error('comment anchor is unavailable')
      const viewport = editor.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      editor.scrollTop += anchorRect.bottom - viewport.top + 24
    })
    await expect(replyEditor).toBeInViewport()
    await expect(anchor).not.toBeInViewport()
    const scrollTopBefore = await editor.evaluate((element) => element.scrollTop)

    await replyEditor.click()
    await page.waitForTimeout(700)

    const scrollTopAfter = await editor.evaluate((element) => element.scrollTop)
    expect(Math.abs(scrollTopAfter - scrollTopBefore)).toBeLessThan(2)
  } finally {
    await app.close()
  }
})

test('scrolls only the selected long thread when the pointer is inside its card', async() => {
  const paragraphs = Array.from({ length: 40 }, (_, index) => `局部滚动段落 ${index + 1}。`)
  const { app, page } = await launchWithMarkdown(paragraphs.join('\n\n'))
  try {
    await addComment(page, 4, '局部滚动根评论', 1, paragraphs[4])
    const card = page.locator('.annotamd-comment-card[data-comment-id]')
    const replyEditor = card.locator('.annotamd-reply-editor textarea')
    const replySubmit = card.locator('.annotamd-reply-submit')
    for (let index = 0; index < 3; index++) {
      await replyEditor.fill(`第 ${index + 1} 条超长回复。${'用于验证评论内部滚动而正文保持不动。'.repeat(24)}`)
      await replySubmit.click()
    }

    const editor = page.locator('.editor-component')
    const header = card.locator('.annotamd-comment-row')
    await header.scrollIntoViewIfNeeded()
    const headerBox = await header.boundingBox()
    if (!headerBox) throw new Error('comment header is unavailable')
    const cardMetrics = await card.evaluate((element) => {
      const list = document.querySelector<HTMLElement>('.annotamd-comment-list')
      if (!list) throw new Error('comment list is unavailable')
      const listRect = list.getBoundingClientRect()
      const cardRect = element.getBoundingClientRect()
      return {
        availableHeight: Math.floor(listRect.bottom - Math.max(cardRect.top, listRect.top) - 12),
        cardHeight: cardRect.height,
        scrollHeight: element.scrollHeight
      }
    })
    expect(cardMetrics.scrollHeight).toBeGreaterThan(cardMetrics.availableHeight)
    await expect(card).toHaveClass(/local-scroll/)
    await expect(card).toHaveCSS('overflow-y', 'auto')
    await expect(header).toHaveCSS('position', 'sticky')
    const actionRow = card.locator('.annotamd-comment-action-row')
    await expect(actionRow).toHaveCSS('position', 'sticky')
    await expect(actionRow).toBeInViewport()
    const actionRowBottomBeforeScroll = await actionRow.evaluate((element) => {
      const card = element.closest<HTMLElement>('.annotamd-comment-card')
      if (!card) throw new Error('comment card is unavailable')
      return card.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom
    })
    expect(Math.abs(actionRowBottomBeforeScroll)).toBeLessThan(3)
    await card.evaluate((element) => {
      element.scrollTop = 0
    })
    const cardHeightBeforeFirstWheel = await card.evaluate(
      (element) => element.getBoundingClientRect().height
    )
    await page.mouse.move(headerBox.x + 20, headerBox.y + 16)
    const editorScrollTopBefore = await editor.evaluate((element) => element.scrollTop)

    await page.mouse.wheel(0, 360)

    await expect.poll(() => card.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    const cardHeightAfterFirstWheel = await card.evaluate(
      (element) => element.getBoundingClientRect().height
    )
    expect(Math.abs(cardHeightAfterFirstWheel - cardHeightBeforeFirstWheel)).toBeLessThan(1)
    const firstLocalScrollTop = await card.evaluate((element) => element.scrollTop)
    const activeWheelPrevented = await card.evaluate((element) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaY: 120
      })
      element.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(activeWheelPrevented).toBe(false)
    await page.mouse.wheel(0, 240)
    await expect.poll(() => card.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(firstLocalScrollTop)
    await expect(actionRow).toBeInViewport()
    const actionRowBottomAfterScroll = await actionRow.evaluate((element) => {
      const card = element.closest<HTMLElement>('.annotamd-comment-card')
      if (!card) throw new Error('comment card is unavailable')
      return card.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom
    })
    expect(Math.abs(actionRowBottomAfterScroll)).toBeLessThan(3)
    const editorScrollTopAfter = await editor.evaluate((element) => element.scrollTop)
    expect(Math.abs(editorScrollTopAfter - editorScrollTopBefore)).toBeLessThan(2)

    const initialReplyHeight = await replyEditor.evaluate(
      (element) => element.getBoundingClientRect().height
    )
    await replyEditor.fill(
      '这是一段会自动换到第二行的回复草稿，用于确认输入框底部始终显示在操作栏上方。'
    )
    await expect.poll(
      () => replyEditor.evaluate((element) => element.getBoundingClientRect().height)
    ).toBeGreaterThan(initialReplyHeight)
    await expect.poll(async() => {
      const [replyBox, actionBox] = await Promise.all([
        replyEditor.boundingBox(),
        actionRow.boundingBox()
      ])
      if (!replyBox || !actionBox) throw new Error('reply controls are unavailable')
      return replyBox.y + replyBox.height - (actionBox.y - 8)
    }).toBeLessThanOrEqual(1)
    await card.locator('.annotamd-reply-cancel').click()

    await editor.hover({ position: { x: 40, y: 80 } })
    await expect(card).toHaveClass(/local-scroll/)
    const externalScrollTopBefore = await editor.evaluate((element) => element.scrollTop)
    await page.mouse.wheel(0, 320)
    await expect(card).toHaveClass(/local-scroll/)
    await expect.poll(
      () => editor.evaluate((element) => element.scrollTop)
    ).toBeGreaterThan(externalScrollTopBefore)
  } finally {
    await app.close()
  }
})

test('resets a long thread to the top after switching to another comment', async() => {
  const paragraphs = Array.from({ length: 40 }, (_, index) => `评论切换段落 ${index + 1}。`)
  const { app, page } = await launchWithMarkdown(paragraphs.join('\n\n'))
  try {
    await addComment(page, 4, '第一个长评论', 1, paragraphs[4])
    const cards = page.locator('.annotamd-comment-card[data-comment-id]')
    const firstCard = cards.nth(0)
    const firstCommentId = await firstCard.getAttribute('data-comment-id')
    if (!firstCommentId) throw new Error('first comment id is unavailable')
    const replyEditor = firstCard.locator('.annotamd-reply-editor textarea')
    const replySubmit = firstCard.locator('.annotamd-reply-submit')
    for (let index = 0; index < 3; index++) {
      await replyEditor.fill(`第 ${index + 1} 条超长回复。${'用于验证重新打开评论时从顶部开始。'.repeat(24)}`)
      await replySubmit.click()
    }
    await addComment(page, 10, '第二个评论。'.repeat(40), 2, paragraphs[10])
    const firstLongCard = page.locator(
      `.annotamd-comment-card[data-comment-id="${firstCommentId}"]`
    )
    const secondCard = page.locator(
      `.annotamd-comment-card[data-comment-id]:not([data-comment-id="${firstCommentId}"])`
    ).first()

    await firstLongCard.locator('.annotamd-thread-toggle').click()

    const header = firstLongCard.locator('.annotamd-comment-row')
    await header.scrollIntoViewIfNeeded()
    const headerBox = await header.boundingBox()
    if (!headerBox) throw new Error('first comment header is unavailable')
    await page.mouse.move(headerBox.x + 20, headerBox.y + 16)
    await page.mouse.wheel(0, 520)
    await expect(firstLongCard).toHaveClass(/local-scroll/)
    await expect.poll(() => firstLongCard.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)

    await secondCard.locator('.annotamd-thread-toggle').click()
    await expect(firstLongCard).not.toHaveClass(/local-scroll/)
    await expect.poll(() => firstLongCard.evaluate((element) => element.scrollTop)).toBe(0)

    await firstLongCard.locator('.annotamd-thread-toggle').click()
    await expect(firstLongCard.evaluate((element) => element.scrollTop)).resolves.toBe(0)
  } finally {
    await app.close()
  }
})

test('keeps every reply separate and lets every Local message edit or delete', async() => {
  const markdown = '多轮评论锚点。\n'
  const { app, page, filePath } = await launchWithMarkdown(markdown)
  try {
    await addComment(page, 0, '最开始的评论', 1, '多轮评论锚点。')
    const card = page.locator('.annotamd-comment-card[data-comment-id]')
    const replyEditor = card.locator('.annotamd-reply-editor textarea')
    const replySubmit = card.locator('.annotamd-reply-submit')

    await expect(card.locator('.annotamd-reply-action')).toHaveCount(0)
    await replyEditor.fill('Local 第一轮回复')
    await replySubmit.click()
    await replyEditor.fill('Local 第二轮回复')
    await replySubmit.click()

    const replies = card.locator('.annotamd-reply-message')
    await expect(replies).toHaveCount(2)
    await expect(card.locator('.annotamd-root-message .annotamd-message-time')).toContainText(/\d{2}:\d{2}/)
    await expect(replies.nth(0).locator('.annotamd-message-author')).toHaveText('Local')
    await expect(replies.nth(0).locator('.annotamd-message-time')).toContainText(/\d{2}:\d{2}/)
    await expect(replies.nth(0).locator('p')).toHaveText('Local 第一轮回复')
    await expect(replies.nth(1).locator('.annotamd-message-author')).toHaveText('Local')
    await expect(replies.nth(1).locator('p')).toHaveText('Local 第二轮回复')
    await expect(card.locator('.annotamd-replies')).toHaveCSS('border-left-width', '0px')
    const messages = await card.locator('.annotamd-thread-message').evaluateAll((elements) =>
      elements.map((element) => {
        const { x, y, height } = element.getBoundingClientRect()
        const { backgroundColor, borderTopWidth } = getComputedStyle(element)
        return { x, y, height, backgroundColor, borderTopWidth }
      })
    )
    expect(messages).toHaveLength(3)
    for (const [index, message] of messages.entries()) {
      expect(message.borderTopWidth).toBe('0px')
      expect(message.backgroundColor).toBe('rgba(0, 0, 0, 0)')
      expect(message.x).toBeCloseTo(messages[0].x)
      expect(message.height).toBeLessThan(52)
      if (index > 0) {
        const previous = messages[index - 1]
        expect(message.y - (previous.y + previous.height)).toBeCloseTo(8)
      }
    }
    await replyEditor.focus()
    const actionRow = card.locator('.annotamd-comment-action-row')
    await expect(actionRow.locator('.annotamd-thread-toggle')).toBeVisible()
    await expect(actionRow.locator('.annotamd-reply-controls')).toBeVisible()
    await expect.poll(async() => {
      const [collapseBox, controlsBox] = await Promise.all([
        actionRow.locator('.annotamd-thread-toggle').boundingBox(),
        actionRow.locator('.annotamd-reply-controls').boundingBox()
      ])
      return Math.abs((collapseBox?.y ?? 0) - (controlsBox?.y ?? 0))
    }).toBeLessThan(2)

    const rootMessage = card.locator('.annotamd-root-message')
    await card.evaluate((element) => {
      element.scrollTop = 0
    })
    await rootMessage.locator('.annotamd-message-overflow summary').click()
    await rootMessage.locator('.annotamd-message-menu button').nth(0).click()
    await rootMessage.locator('textarea').fill('最开始的评论已编辑')
    await rootMessage.locator('.annotamd-message-actions button').nth(0).click()
    await expect(rootMessage.locator('p')).toHaveText('最开始的评论已编辑')

    await replies.nth(0).scrollIntoViewIfNeeded()
    await replies.nth(0).locator('.annotamd-message-overflow summary').click()
    await replies.nth(0).locator('.annotamd-message-menu button').nth(0).click()
    await replies.nth(0).locator('textarea').fill('Local 第一轮已编辑')
    await replies.nth(0).locator('.annotamd-message-actions button').nth(0).click()
    await expect(replies.nth(0).locator('p')).toHaveText('Local 第一轮已编辑')
    await expect(replies.nth(1).locator('p')).toHaveText('Local 第二轮回复')

    await expect.poll(async() => page.evaluate(async({ pathname, content }) => {
      const document = await window.electron.ipcRenderer.invoke('annotamd::comments::load', pathname, content)
      return document.comments[0]?.replies.length ?? 0
    }, { pathname: filePath, content: markdown })).toBe(2)

    const agentReplyId = `agent-reply-${Date.now()}`
    await page.evaluate(async({ pathname, replyId, content }) => {
      const document = await window.electron.ipcRenderer.invoke('annotamd::comments::load', pathname, content)
      const comment = document.comments[0]
      comment.replies.push({
        id: replyId,
        body: `Agent 第三轮回复。${'自动滚动到最新消息。'.repeat(40)}`,
        author: 'agent',
        createdAt: Date.now()
      })
      await window.electron.ipcRenderer.invoke('annotamd::comments::replace', {
        filePath: pathname,
        markdown: content,
        expectedRevision: document.revision,
        comments: document.comments
      })
    }, { pathname: filePath, replyId: agentReplyId, content: markdown })
    await sendIpcToRenderer(app, 'annotamd::comments::changed', filePath)

    await expect(replies).toHaveCount(3)
    await expect(replies.nth(2).locator('.annotamd-message-author')).toHaveText('Agent')
    await expect(replies.nth(2).locator('p')).toContainText('Agent 第三轮回复')
    await expect(replies.nth(2).locator('.annotamd-message-actions')).toHaveCount(0)
    await expect(card).toHaveClass(/local-scroll/)
    await expect.poll(() => card.evaluate((element) => (
      element.scrollHeight - element.clientHeight
    ))).toBeGreaterThan(0)
    await expect.poll(() => card.evaluate((element) => (
      Math.abs(element.scrollTop - (element.scrollHeight - element.clientHeight))
    ))).toBeLessThanOrEqual(1)
    await card.evaluate((element) => {
      element.scrollTop = 0
    })
    await expect(rootMessage.locator('.annotamd-message-overflow summary')).toBeVisible()
    await replies.nth(0).scrollIntoViewIfNeeded()
    await expect(replies.nth(0).locator('.annotamd-message-overflow summary')).toBeVisible()

    await replyEditor.scrollIntoViewIfNeeded()
    await replyEditor.fill(`Local 第四轮回复。${'手动回复也自动滚动。'.repeat(40)}`)
    await replySubmit.click()
    await expect(replies).toHaveCount(4)
    await expect(replies.nth(3).locator('.annotamd-message-author')).toHaveText('Local')
    await expect.poll(() => card.evaluate((element) => (
      Math.abs(element.scrollTop - (element.scrollHeight - element.clientHeight))
    ))).toBeLessThanOrEqual(1)

    await replies.nth(0).locator('.annotamd-message-overflow summary').click()
    await replies.nth(0).locator('.annotamd-message-menu button').nth(1).click()
    await expect(replies).toHaveCount(3)
    await expect(replies.nth(0).locator('p')).toHaveText('Local 第二轮回复')
    await expect(replies.nth(1).locator('p')).toContainText('Agent 第三轮回复')
  } finally {
    await app.close()
  }
})

test('centers the start panel after closing the last tab with comments open', async() => {
  const { app, page } = await launchWithMarkdown('关闭标签页后的居中锚点。\n')
  try {
    await addComment(page, 0, '保持批注栏开启', 1, '关闭标签页后的居中锚点。')
    await expect(page.locator('.editor-container')).toHaveClass(/comment-pane-open/)

    await sendIpcToRenderer(app, 'annotamd::editor-close-tab')
    const emptyState = page.locator('.recent-files-projects')
    const startPanel = page.locator('.start-panel')
    await expect(emptyState).toBeVisible()
    await expect(page.locator('.editor-container')).not.toHaveClass(/comment-pane-open/)
    await expect.poll(async() => page.locator('.editor-container').evaluate((element) => {
      return getComputedStyle(element).getPropertyValue('--annotamd-comment-pane-width').trim()
    })).toBe('0px')
    await expect.poll(async() => {
      const [containerBox, panelBox] = await Promise.all([
        emptyState.boundingBox(),
        startPanel.boundingBox()
      ])
      if (!containerBox || !panelBox) return Number.POSITIVE_INFINITY
      const containerCenter = containerBox.x + containerBox.width / 2
      const panelCenter = panelBox.x + panelBox.width / 2
      return Math.abs(containerCenter - panelCenter)
    }).toBeLessThan(1)
  } finally {
    await app.close()
  }
})

test('orders comments by their anchors and keeps positions stable while cards leave the viewport', async() => {
  const trailingParagraphs = Array.from({ length: 40 }, (_, index) => `滚动填充 ${index + 1}。`)
  const { app, page } = await launchWithMarkdown([
    '上方批注锚点。',
    '',
    '间隔内容。',
    '',
    '下方批注锚点。',
    '',
    ...trailingParagraphs
  ].join('\n'))
  try {
    await addComment(page, 0, '上方评论', 1, '上方批注锚点。')
    await selectParagraphText(page, 2)
    await page.locator('.mu-format-picker li.annotamd_comment').click()

    const savedCard = page.locator('.annotamd-comment-card[data-comment-id]').filter({
      has: page.getByText('上方评论', { exact: true })
    })
    const composer = page.locator('.annotamd-composer-card')
    await expect(composer).toBeVisible()
    await expect.poll(async() => {
      const [savedTop, composerTop] = await Promise.all([
        savedCard.evaluate((card) => Number.parseFloat((card as HTMLElement).style.top)),
        composer.evaluate((card) => Number.parseFloat((card as HTMLElement).style.top))
      ])
      return composerTop > savedTop
    }).toBe(true)

    await composer.locator('textarea').fill('下方评论')
    await composer.locator('.annotamd-composer-actions button:not(.annotamd-send-agent)').click()
    const cards = page.locator('.annotamd-comment-card[data-comment-id]')
    await expect(cards).toHaveCount(2)

    await expect.poll(async() => cards.evaluateAll((elements) => elements.every(
      (element) => Number.isFinite(Number.parseFloat((element as HTMLElement).style.top))
    ))).toBe(true)

    const positionsBefore = await cards.evaluateAll((elements) => elements.map(
      (element) => Number.parseFloat((element as HTMLElement).style.top)
    ))
    await page.locator('.editor-component').evaluate((editor, scrollTop) => {
      editor.scrollTop = scrollTop
      editor.dispatchEvent(new Event('scroll'))
    }, positionsBefore[0] + 1)
    await expect.poll(async() => cards.evaluateAll((elements) => elements.map(
      (element) => Number.parseFloat((element as HTMLElement).style.top)
    ))).toEqual(positionsBefore)
    await expect.poll(async() => cards.evaluateAll((elements) => elements.every(
      (element) => getComputedStyle(element).visibility === 'visible'
    ))).toBe(true)

    await page.locator('.editor-component').evaluate((editor) => {
      editor.scrollTop = editor.scrollHeight
      editor.dispatchEvent(new Event('scroll'))
    })
    await expect.poll(async() => cards.evaluateAll((elements) => {
      return elements.every((element) => getComputedStyle(element).visibility === 'visible')
    })).toBe(true)

    await page.locator('.editor-component').evaluate((editor) => {
      editor.scrollTop = 0
      editor.dispatchEvent(new Event('scroll'))
    })
    await expect.poll(async() => cards.evaluateAll((elements) => elements.map(
      (element) => Number.parseFloat((element as HTMLElement).style.top)
    ))).toEqual(positionsBefore)
  } finally {
    await app.close()
  }
})

test('draws one geometrically aligned underline across inline-code padding', async() => {
  const { app, page } = await launchWithMarkdown('必须使用 `dify-app-preflight`，并传入。\n')
  try {
    await addComment(page, 0, '跨行内代码评论', 1, '必须使用 `dify-app-preflight`，并传入。')
    const code = page.locator('code.mu-inline-rule')

    await expect(code).not.toHaveClass(/annotamd-(?:active-)?comment-code-bridge/)
    const lines = page.locator('.annotamd-comment-line-layer .annotamd-comment-line')
    await expect(lines).toHaveCount(1)
    await expect(lines).toHaveCSS('height', '2px')
    await expect.poll(async() => {
      const [lineBox, codeBox] = await Promise.all([
        lines.boundingBox(),
        code.boundingBox()
      ])
      return !!lineBox && !!codeBox &&
        lineBox.x <= codeBox.x &&
        lineBox.x + lineBox.width >= codeBox.x + codeBox.width
    }).toBe(true)
  } finally {
    await app.close()
  }
})

test('draws exactly one underline for every wrapped visual line', async() => {
  const text = 'context — 对话上下文快照。注意是副本（`agent.ts:414-420` 的 `createContextSnapshot()` 创建），Loop 运行期间对 context 的修改不会影响 Agent 类的原始状态。'
  const { app, page } = await launchWithMarkdown(`${text}\n`)
  try {
    await page.locator('.mu-container').evaluate((container: HTMLElement) => {
      container.style.width = '560px'
    })
    await addComment(page, 0, '换行几何下划线', 1, text)

    const metrics = await page.locator('.annotamd-comment-line').evaluateAll((lines) =>
      lines.map((line) => {
        const rect = line.getBoundingClientRect()
        return { top: rect.top, width: rect.width, height: rect.height }
      })
    )
    expect(metrics.length).toBeGreaterThan(1)
    expect(metrics.every(({ width, height }) => width > 0 && height === 2)).toBe(true)
    expect(new Set(metrics.map(({ top }) => Math.round(top))).size).toBe(metrics.length)
    await expect(page.locator('[class*="annotamd-comment-code-bridge"]')).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('creates one comment across paragraphs and list items', async() => {
  const { app, page } = await launchWithMarkdown([
    '跨块评论起点。',
    '',
    '- 列表项一。',
    '- 列表项二。',
    '',
    '跨块评论终点。'
  ].join('\n'))
  try {
    await selectAcrossParagraphs(page, 0, 3)
    const toolbar = page.locator('.mu-format-picker')
    await expect(toolbar).toBeVisible()
    for (const item of [
      'text_style',
      'strong',
      'del',
      'em',
      'u',
      'inline_code',
      'color_palette',
      'annotamd_comment',
      'annotamd_delete_selection'
    ]) await expect(toolbar.locator(`li.${item}`)).toBeVisible()
    await expect(toolbar.locator('li.link')).toHaveCount(0)

    const endParagraph = page.locator('span.mu-paragraph-content').nth(3)
    const [toolbarBox, endBox] = await Promise.all([
      toolbar.boundingBox(),
      endParagraph.boundingBox()
    ])
    expect(toolbarBox).not.toBeNull()
    expect(endBox).not.toBeNull()
    expect(toolbarBox!.y).toBeGreaterThanOrEqual(endBox!.y + endBox!.height - 1)

    await toolbar.locator('li.annotamd_comment').click()
    const composer = page.locator('.annotamd-composer-card')
    await expect(composer).toBeVisible()
    await expect(composer.locator('blockquote')).toContainText(
      '跨块评论起点。列表项一。列表项二。跨块评论终点。'
    )
    await composer.locator('textarea').fill('跨块评论')
    await composer.locator('.annotamd-composer-actions button:not(.annotamd-send-agent)').click()

    const card = page.locator('.annotamd-comment-card[data-comment-id]')
    await expect(card).toHaveCount(1)
    await expect(card.locator('blockquote')).toContainText('跨块评论起点。')
    await expect(card.locator('blockquote')).toContainText('跨块评论终点。')
    await expect(card.locator('blockquote')).toHaveCSS('white-space', 'nowrap')
    await expect(card.locator('blockquote')).toHaveCSS('text-overflow', 'ellipsis')
    await expect(page.locator('.annotamd-comment-list')).toHaveCSS('padding-left', '8px')

    const lineBounds = await page.locator('.annotamd-comment-line').evaluateAll((lines) =>
      lines.map((line) => {
        const rect = line.getBoundingClientRect()
        return { top: rect.top, left: rect.left, right: rect.right }
      })
    )
    const textBounds = await page.locator('span.mu-paragraph-content').evaluateAll((paragraphs) =>
      paragraphs.map((paragraph) => {
        const rect = paragraph.getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
      })
    )
    expect(lineBounds).toHaveLength(textBounds.length)
    for (const line of lineBounds) {
      const text = textBounds.find(({ top, bottom }) => line.top >= top - 2 && line.top <= bottom + 2)
      expect(text).toBeDefined()
      expect(line.left).toBeGreaterThanOrEqual(text!.left - 1)
      expect(line.right).toBeLessThanOrEqual(text!.right + 1)
    }
  } finally {
    await app.close()
  }
})

test('keeps a cross-block selection after choosing the current paragraph style', async() => {
  const { app, page } = await launchWithMarkdown('第一段选区。\n\n第二段选区。\n')
  try {
    const paragraphs = page.locator('span.mu-paragraph-content')
    const [firstBox, secondBox] = await Promise.all([
      paragraphs.nth(0).boundingBox(),
      paragraphs.nth(1).boundingBox()
    ])
    expect(firstBox).not.toBeNull()
    expect(secondBox).not.toBeNull()
    await page.mouse.move(firstBox!.x + 1, firstBox!.y + firstBox!.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      secondBox!.x + secondBox!.width - 1,
      secondBox!.y + secondBox!.height / 2,
      { steps: 10 }
    )
    await page.mouse.up()
    await page.waitForTimeout(150)
    const selectedText = '第一段选区。\n\n第二段选区。'
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(selectedText)

    const toolbar = page.locator('.mu-format-picker')
    await toolbar.locator('li.text_style').click()
    await toolbar.locator('[data-paragraph-type="paragraph"]').click()

    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(selectedText)
    await expect(page.locator('span.mu-paragraph-content')).toHaveCount(2)
  } finally {
    await app.close()
  }
})

test('keeps the text anchor visible while expanding threads and navigating comments', async() => {
  const paragraphs = Array.from({ length: 48 }, (_, index) => `评论导航段落 ${index + 1}。`)
  const firstIndex = 5
  const secondIndex = 42
  const { app, page } = await launchWithMarkdown(paragraphs.join('\n\n'))
  try {
    await addComment(
      page,
      firstIndex,
      '第一条长评论',
      1,
      paragraphs[firstIndex]
    )
    const firstCard = page.locator('.annotamd-comment-card[data-comment-id]').filter({
      hasText: '第一条长评论'
    })
    const replyEditor = firstCard.locator('.annotamd-reply-editor textarea')
    const replySubmit = firstCard.locator('.annotamd-reply-submit')
    for (const reply of ['第一轮较长回复内容', '第二轮较长回复内容', '第三轮最新回复内容']) {
      await replyEditor.fill(reply)
      await replySubmit.click()
    }

    const secondAnchorBeforeComment = page.locator('span.mu-paragraph-content').nth(secondIndex)
    await secondAnchorBeforeComment.evaluate((anchor) => {
      const scroller = document.querySelector<HTMLElement>('.editor-component')
      if (!scroller) throw new Error('editor scroller is unavailable')
      const viewport = scroller.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      scroller.scrollTop += anchorRect.top - (viewport.top + viewport.height * 0.4)
      scroller.dispatchEvent(new Event('scroll'))
    })
    await expect(secondAnchorBeforeComment).toBeInViewport()
    await addComment(
      page,
      secondIndex,
      '第二条远距离评论',
      2,
      paragraphs[secondIndex]
    )
    const secondCard = page.locator('.annotamd-comment-card[data-comment-id]').filter({
      hasText: '第二条远距离评论'
    })
    const firstAnchor = page.locator('span.mu-paragraph-content').nth(firstIndex)
    const secondAnchor = page.locator('span.mu-paragraph-content').nth(secondIndex)
    const editor = page.locator('.editor-component')

    await expect(firstCard.locator('.annotamd-comment-scope')).toHaveText('Selection')
    await expect(firstCard.locator('.annotamd-comment-card-actions > button')).toHaveText('Resolve')
    await expect.poll(async() => firstCard.locator('.annotamd-comment-row').evaluate(
      (element) => element.getBoundingClientRect().height
    )).toBeLessThanOrEqual(34)
    await expect(firstCard).toHaveClass(/compact/)
    await expect(firstCard.locator('.annotamd-thread-message:visible')).toHaveCount(1)
    await expect(firstCard.locator('.annotamd-thread-toggle')).toContainText('4')

    await firstAnchor.evaluate((anchor) => {
      const scroller = document.querySelector<HTMLElement>('.editor-component')
      if (!scroller) throw new Error('editor scroller is unavailable')
      const viewport = scroller.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      scroller.scrollTop += anchorRect.top - (viewport.top + viewport.height * 0.28)
      scroller.dispatchEvent(new Event('scroll'))
    })
    await expect(firstAnchor).toBeInViewport()
    const scrollBeforeFocus = await editor.evaluate((element) => element.scrollTop)

    await firstAnchor.click()
    await expect(firstCard).toHaveClass(/selected/)
    await expect(firstCard).not.toHaveClass(/compact/)
    await expect(firstCard.locator('.annotamd-thread-message:visible')).toHaveCount(4)
    await expect.poll(async() => {
      const [cardTop, anchorTop] = await Promise.all([
        firstCard.evaluate((element) => element.getBoundingClientRect().top),
        firstAnchor.evaluate((element) => element.getBoundingClientRect().top)
      ])
      return Math.abs(cardTop - anchorTop)
    }).toBeLessThan(2)
    await page.waitForTimeout(400)
    await expect.poll(async() => Math.abs(
      await editor.evaluate((element) => element.scrollTop) - scrollBeforeFocus
    )).toBeLessThan(2)

    const scrollBeforeCollapse = await editor.evaluate((element) => element.scrollTop)
    await firstCard.locator('.annotamd-thread-toggle').click()
    await expect(firstCard).toHaveClass(/compact/)
    await expect(firstCard.locator('.annotamd-thread-message:visible')).toHaveCount(1)
    await expect.poll(async() => Math.abs(
      await editor.evaluate((element) => element.scrollTop) - scrollBeforeCollapse
    )).toBeLessThan(2)

    await secondAnchor.evaluate((anchor) => {
      const scroller = document.querySelector<HTMLElement>('.editor-component')
      if (!scroller) throw new Error('editor scroller is unavailable')
      const viewport = scroller.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      scroller.scrollTop += anchorRect.top - (viewport.top + viewport.height * 0.4)
      scroller.dispatchEvent(new Event('scroll'))
    })
    await expect(secondAnchor).toBeInViewport()
    const scrollBeforeSecondFocus = await editor.evaluate((element) => element.scrollTop)
    await secondAnchor.click()
    await expect(secondCard).toHaveClass(/selected/)
    await expect(secondCard.locator('.annotamd-comment-next')).toBeDisabled()
    await expect(secondCard.locator('.annotamd-comment-previous')).toBeEnabled()
    await expect.poll(async() => Math.abs(
      await editor.evaluate((element) => element.scrollTop) - scrollBeforeSecondFocus
    )).toBeLessThan(2)
    await expect.poll(async() => {
      const [cardTop, anchorTop] = await Promise.all([
        secondCard.evaluate((element) => element.getBoundingClientRect().top),
        secondAnchor.evaluate((element) => element.getBoundingClientRect().top)
      ])
      return Math.abs(cardTop - anchorTop)
    }).toBeLessThan(2)

    await secondCard.locator('.annotamd-comment-previous').click()
    await expect(firstCard).toHaveClass(/selected/)
    await expect.poll(async() => firstAnchor.evaluate((anchor) => {
      const scroller = document.querySelector<HTMLElement>('.editor-component')
      if (!scroller) return Number.POSITIVE_INFINITY
      const viewport = scroller.getBoundingClientRect()
      const anchorRect = anchor.getBoundingClientRect()
      return Math.abs(
        (anchorRect.top - viewport.top) / viewport.height - 0.28
      )
    })).toBeLessThan(0.03)
  } finally {
    await app.close()
  }
})

test('jumps to the first comment in document order from the bottom of the pane', async() => {
  const paragraphs = Array.from({ length: 80 }, (_, index) => `Comment jump paragraph ${index + 1}.`)
  const anchorIndex = 30
  const firstQuote = 'First anchor.'
  const secondQuote = 'Second anchor.'
  paragraphs[anchorIndex] = `${firstQuote} ${secondQuote}`
  const { app, page } = await launchWithMarkdown(paragraphs.join('\n\n'))
  try {
    const editor = page.locator('.editor-component')
    const anchor = editor.locator('.mu-paragraph-content').nth(anchorIndex)
    await anchor.scrollIntoViewIfNeeded()
    await addComment(page, anchorIndex, 'Created first', 1, secondQuote, firstQuote.length + 1)
    await addComment(page, anchorIndex, 'First in the document', 2, firstQuote, 0, firstQuote.length)

    const pane = page.locator('.annotamd-comment-pane')
    const jump = pane.getByRole('button', { name: /Jump to the first comment|跳转到第一条批注/ })
    const firstCard = pane.locator('.annotamd-comment-card').filter({ hasText: 'First in the document' })
    const secondCard = pane.locator('.annotamd-comment-card').filter({ hasText: 'Created first' })

    for (const edge of ['top', 'bottom'] as const) {
      await editor.evaluate((element, target) => {
        element.scrollTop = target === 'top' ? 0 : element.scrollHeight
      }, edge)
      await expect(anchor).not.toBeInViewport()
      await expect(firstCard).not.toBeInViewport()
      await expect(jump).toBeInViewport()
      await expect.poll(async() => {
        const [paneBox, buttonBox] = await Promise.all([pane.boundingBox(), jump.boundingBox()])
        return paneBox!.y + paneBox!.height - buttonBox!.y - buttonBox!.height
      }).toBeCloseTo(14, 0)

      if (edge === 'top') await jump.click()
      else await jump.press('Enter')
      await expect(firstCard).toHaveClass(/\bselected\b/)
      await expect(secondCard).not.toHaveClass(/\bselected\b/)
      await expect(anchor).toBeInViewport()
      await expect(firstCard).toBeInViewport()
    }
  } finally {
    await app.close()
  }
})

test('uses one shared scrollbar at the far right for the editor and comments', async() => {
  const trailingParagraphs = Array.from({ length: 50 }, (_, index) => `共享滚动填充 ${index + 1}。`)
  const { app, page } = await launchWithMarkdown([
    '共享滚动批注锚点。',
    '',
    ...trailingParagraphs
  ].join('\n'))
  try {
    await addComment(page, 0, '共享滚动评论', 1, '共享滚动批注锚点。')
    const editor = page.locator('.annotamd-editor-scroll-container')
    const commentList = page.locator('.annotamd-comment-list')

    const header = page.locator('.annotamd-comment-header')
    const headerTitle = page.locator('.annotamd-comment-title')
    const tabs = page.locator('.editor-tabs')
    await expect(commentList).toHaveCSS('overflow-y', 'auto')
    await expect(commentList).not.toHaveClass(/annotamd-scrollbar-visible/)
    await expect(headerTitle).toHaveCSS('font-size', '14px')
    await expect(headerTitle).toHaveCSS('line-height', '20px')
    await expect.poll(async() => {
      const [headerRect, tabsRect] = await Promise.all([
        header.evaluate((element) => {
          const { top, bottom, height } = element.getBoundingClientRect()
          return { top, bottom, height }
        }),
        tabs.evaluate((element) => {
          const { top, bottom, height } = element.getBoundingClientRect()
          return { top, bottom, height }
        })
      ])
      return Math.max(
        Math.abs(headerRect.top - tabsRect.top),
        Math.abs(headerRect.bottom - tabsRect.bottom),
        Math.abs(headerRect.height - tabsRect.height)
      )
    }).toBeLessThan(1)
    await expect.poll(async() => {
      const [headerShadow, tabsShadow] = await Promise.all([
        header.evaluate((element) => getComputedStyle(element).boxShadow),
        tabs.evaluate((element) => getComputedStyle(element).boxShadow)
      ])
      return headerShadow === tabsShadow
    }).toBe(true)
    await commentList.hover()
    await page.mouse.wheel(0, 500)

    await expect.poll(() => editor.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    await expect.poll(async() => {
      const [editorTop, commentTop] = await Promise.all([
        editor.evaluate((element) => element.scrollTop),
        commentList.evaluate((element) => element.scrollTop)
      ])
      return Math.abs(editorTop - commentTop)
    }).toBeLessThan(1)
    await expect.poll(async() => {
      const [editorRange, commentRange] = await Promise.all([
        editor.evaluate((element) => element.scrollHeight - element.clientHeight),
        commentList.evaluate((element) => element.scrollHeight - element.clientHeight)
      ])
      return Math.abs(editorRange - commentRange)
    }).toBeLessThan(1)
    await expect(commentList).toHaveClass(/annotamd-scrollbar-visible/)
    await page.waitForTimeout(5_100)
    await expect(commentList).not.toHaveClass(/annotamd-scrollbar-visible/)

    await page.locator('.annotamd-pane-close').click()
    await expect(page.locator('.annotamd-comment-pane')).toHaveCount(0)
    await expect(editor).not.toHaveClass(/annotamd-shared-scroll-source/)
    await expect(editor).toHaveClass(/annotamd-auto-hide-scrollbar/)
    await expect(editor).not.toHaveClass(/annotamd-scrollbar-visible/)

    await editor.evaluate((element) => {
      const maxScrollTop = element.scrollHeight - element.clientHeight
      element.scrollTop = element.scrollTop > 0 ? 0 : Math.min(100, maxScrollTop)
      element.dispatchEvent(new Event('scroll'))
    })
    await expect(editor).toHaveClass(/annotamd-scrollbar-visible/)
    await page.waitForTimeout(5_100)
    await expect(editor).not.toHaveClass(/annotamd-scrollbar-visible/)
  } finally {
    await app.close()
  }
})

test.describe('AnnotaMD comment anchors in Electron', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('重复文字：需要修正。\n\n中间内容。\n\n重复文字：需要修正。\n')
    app = launched.app
    page = launched.page
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('tracks the selected duplicate through partial edits and removes it after a full replacement', async() => {
    await addComment(page, 2, '只修改第二处')
    await selectParagraphText(page, 0, 0, 1)
    await page.keyboard.type('新')
    await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(1)
    await expect(page.locator('.annotamd-comment-card blockquote')).toContainText('重复文字：需要修正。')

    await selectParagraphText(page, 2, 0, 1)
    await page.keyboard.type('新')
    await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(1)
    await expect(page.locator('span.mu-paragraph-content').nth(2)).toHaveText('新复文字：需要修正。')
    await selectParagraphText(page, 2)
    await page.keyboard.type('整段替换')
    await expect(page.locator('.annotamd-comment-card[data-comment-id]')).toHaveCount(0)
  })
})

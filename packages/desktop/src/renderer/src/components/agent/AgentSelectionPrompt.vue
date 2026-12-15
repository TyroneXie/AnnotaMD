<template>
  <Teleport to="body">
    <section
      ref="panel"
      class="agent-selection-prompt"
      data-muya-block-hover-ignore
      :class="{ 'is-dragging': dragging }"
      :style="position"
      role="dialog"
      :aria-label="t('title')"
    >
      <div
        class="selection-context"
        :title="t('dragHint')"
        @pointerdown="startDrag"
      >
        <blockquote :title="context.selectedText">
          {{ context.selectedText }}
        </blockquote>
        <button
          type="button"
          class="icon-button close-button"
          :aria-label="tCommon('dialog.close')"
          @click="emit('close')"
        >
          <Close />
        </button>
      </div>
      <form
        v-if="!hasApplied"
        @submit.prevent="submit"
      >
        <textarea
          ref="input"
          v-model="instruction"
          :readonly="running"
          :placeholder="t('placeholder')"
          :aria-label="t('placeholder')"
          rows="2"
          @keydown.enter="onEnter"
        />
        <div class="prompt-actions">
          <span
            v-if="running"
            role="status"
          >{{ t('running') }}</span>
          <button
            v-if="running"
            type="button"
            @click="cancel"
          >
            {{ tCommon('common.cancel') }}
          </button>
          <button
            v-else
            type="submit"
            class="primary-action icon-button"
            :aria-label="t('send')"
            :title="t('send')"
            :disabled="!instruction.trim()"
          >
            <ArrowUp />
          </button>
        </div>
      </form>
      <p
        v-if="error"
        role="alert"
        class="prompt-error"
      >
        {{ error }}
      </p>
      <div
        v-if="turns.length"
        class="prompt-result"
        aria-live="polite"
      >
        <div class="prompt-result-header">
          <span>{{ t('reply') }}</span>
          <button
            v-if="turns.length > 1"
            type="button"
            class="history-toggle"
            :aria-expanded="historyExpanded"
            @click="toggleHistory"
          >
            <ArrowRight aria-hidden="true" />
            {{ t('history', { count: turns.length - 1 }) }}
          </button>
        </div>
        <div
          v-for="turn in visibleTurns"
          :key="turn.id"
          class="prompt-turn"
        >
          <p class="turn-question">
            {{ turn.instruction }}
          </p>
          <div class="result-text">
            <template
              v-for="(part, index) in replyPartsFor(turn.text)"
              :key="index"
            >
              <div
                v-if="part.type === 'html'"
                class="result-markdown"
              >
                <!-- eslint-disable-next-line vue/no-v-html -->
                <div v-html="part.html" />
              </div>
              <pre
                v-else
                class="result-code"
              ><code>{{ part.code }}</code></pre>
            </template>
          </div>
          <span
            v-if="turn.applied"
            class="result-status"
          >
            <Check />
            {{ t('applied') }}
          </span>
          <div
            v-else-if="turn.kind === 'replacement'"
            class="result-text"
          >
            {{ turn.replacementMarkdown || t('remove') }}
          </div>
        </div>
      </div>
    </section>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type CSSProperties } from 'vue'
import { ArrowRight, ArrowUp, Check, Close } from '@element-plus/icons-vue'
import { renderAgentMarkdown } from './agentMarkdown'
import { useI18n } from 'vue-i18n'
import { useAiSettingsStore } from '@/store/aiSettings'
import type { AiSelectionContext, AiSelectionResult, AiSelectionTurn } from '@shared/types/aiSelection'
import en from '../../../../../static/locales/en.json'
import zhCN from '../../../../../static/locales/zh-CN.json'

interface ISelectionTurnView {
  id: string
  instruction: string
  text: string
  kind: Exclude<AiSelectionResult['kind'], 'context-overflow'>
  replacementMarkdown?: string
  applied: boolean
}

const props = defineProps<{
  range: Range
  context: AiSelectionContext
  applyReplacement: (replacement: string) => boolean
}>()
const emit = defineEmits<{ close: [] }>()
const { t: tCommon } = useI18n({ useScope: 'global' })
// Bundle the prompt's copy with the component so it also works with a cached locale.
const { t } = useI18n({
  useScope: 'local',
  messages: { en: en.annotamd.agentSelection, 'zh-CN': zhCN.annotamd.agentSelection }
})
const settings = useAiSettingsStore()
const panel = ref<HTMLElement>()
const input = ref<HTMLTextAreaElement>()
const instruction = ref('')
const running = ref(false)
const error = ref('')
const turns = ref<ISelectionTurnView[]>([])
const historyExpanded = ref(false)
const visibleTurns = computed(() => (
  historyExpanded.value ? turns.value.slice().reverse() : turns.value.slice(-1)
))
const position = shallowRef<CSSProperties>({ visibility: 'hidden' })
const dragging = ref(false)
const userPositioned = ref(false)
const dragOrigin = { left: 0, top: 0, x: 0, y: 0 }
const dragPosition = { left: 0, top: 0 }
const hasApplied = computed(() => turns.value.some(turn => turn.applied))
const replyPartsFor = (text: string) => (text ? renderAgentMarkdown(text) : [])
const historyForRequest = (): AiSelectionTurn[] => turns.value.map(turn => ({
  instruction: turn.instruction,
  answer: turn.text
}))
const highlightName = 'annotamd-agent-selection'
const anchorElement = props.range.startContainer.parentElement?.closest('.mu-content')
let editedAnchor: Range | undefined
let requestId: string | undefined
let resizeObserver: ResizeObserver | undefined

const toggleHistory = async (): Promise<void> => {
  historyExpanded.value = !historyExpanded.value
  if (!historyExpanded.value) return

  await nextTick()
  const card = panel.value
  if (!card) return
  const reply = card.querySelector<HTMLElement>('.prompt-turn + .prompt-turn .result-text')
  if (!reply) return

  const firstLineBottom = reply.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(reply).lineHeight)
  const visibleBottom = card.getBoundingClientRect().top + card.clientTop + card.clientHeight
  if (firstLineBottom > visibleBottom) {
    card.scrollTop += Math.ceil(firstLineBottom - visibleBottom)
  }
}

const clampToViewport = (left: number, top: number): { left: number; top: number } => {
  const margin = 12
  const width = panel.value?.offsetWidth ?? 0
  const height = panel.value?.offsetHeight ?? 0
  return {
    left: Math.max(margin, Math.min(left, window.innerWidth - width - margin)),
    top: Math.max(margin, Math.min(top, window.innerHeight - height - margin))
  }
}

const startDrag = (event: PointerEvent): void => {
  if (!panel.value || (event.target as HTMLElement | null)?.closest('button')) return
  const rect = panel.value.getBoundingClientRect()
  dragOrigin.left = rect.left
  dragOrigin.top = rect.top
  dragOrigin.x = event.clientX
  dragOrigin.y = event.clientY
  dragging.value = true
  event.preventDefault()
}

const moveDrag = (event: PointerEvent): void => {
  if (!dragging.value) return
  const next = clampToViewport(
    dragOrigin.left + event.clientX - dragOrigin.x,
    dragOrigin.top + event.clientY - dragOrigin.y
  )
  dragPosition.left = next.left
  dragPosition.top = next.top
  userPositioned.value = true
  position.value = { left: `${next.left}px`, top: `${next.top}px` }
}

const endDrag = (): void => {
  dragging.value = false
}

const place = (): void => {
  if (!panel.value) return
  if (userPositioned.value) {
    // Keep the user's chosen spot instead of snapping back to the selection.
    const next = clampToViewport(dragPosition.left, dragPosition.top)
    dragPosition.left = next.left
    dragPosition.top = next.top
    position.value = { left: `${next.left}px`, top: `${next.top}px` }
    return
  }
  const anchorRect = (editedAnchor ?? props.range).getBoundingClientRect()
  const range = hasApplied.value && !anchorRect.height && anchorElement
    ? anchorElement.getBoundingClientRect()
    : anchorRect

  // A collapsed anchor has no position to follow, so keep the last one. The card
  // never hides itself: it tracks the selection while that stays on screen and
  // parks at the viewport edge once the selection scrolls away.
  if (!range.height) return

  const margin = 12
  const gap = 10
  const { offsetWidth: width, offsetHeight: height } = panel.value
  const left = (range.left + range.right - width) / 2
  const above = range.top - gap - height
  const top = above >= margin ? above : range.bottom + gap
  const next = clampToViewport(left, top)
  position.value = { left: `${next.left}px`, top: `${next.top}px` }
}

const stop = (): void => {
  if (!requestId) return
  const stopped = requestId
  requestId = undefined
  running.value = false
  void window.electron.ipcRenderer.invoke('annotamd::ai::selection:stop', stopped).catch(() => {})
}

const cancel = (): void => {
  stop()
  input.value?.focus({ preventScroll: true })
}

const submit = async (): Promise<void> => {
  const prompt = instruction.value.trim()
  if (!prompt || running.value) return
  const id = window.crypto.randomUUID()
  requestId = id
  running.value = true
  error.value = ''
  try {
    await settings.initialize()
    if (requestId !== id) return
    const response = await window.electron.ipcRenderer.invoke('annotamd::ai::selection:run', {
      requestId: id,
      instruction: prompt,
      context: { ...props.context },
      history: historyForRequest(),
      modelId: settings.selectedAgentModel
    })
    if (requestId !== id) return
    if (response.kind === 'context-overflow') {
      error.value = t('contextOverflow')
      return
    }
    const turn: ISelectionTurnView = {
      id,
      instruction: prompt,
      text: response.text,
      kind: response.kind,
      replacementMarkdown: response.kind === 'replacement' ? response.replacementMarkdown : undefined,
      applied: false
    }
    if (response.kind === 'replacement') {
      turn.applied = props.applyReplacement(response.replacementMarkdown)
      if (turn.applied) {
        CSS.highlights?.delete(highlightName)
        const selection = document.getSelection()
        if (selection?.rangeCount) editedAnchor = selection.getRangeAt(0).cloneRange()
        place()
      } else {
        error.value = t('stale')
      }
    }
    turns.value = [...turns.value, turn]
    historyExpanded.value = false
    instruction.value = ''
  } catch (reason) {
    if (requestId === id) {
      error.value = (reason instanceof Error ? reason.message : String(reason))
        .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    }
  } finally {
    if (requestId === id) {
      requestId = undefined
      running.value = false
    }
  }
}

const onEnter = (event: KeyboardEvent): void => {
  if (event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  void submit()
}

const onEscape = (event: KeyboardEvent): void => {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
}

// The card is dismissible on purpose only: it must survive stray clicks in the
// document, so a reader who clicks by accident keeps the reply on screen. Use
// the ✕ button (or Escape) to close it.
onMounted(() => {
  CSS.highlights?.set(highlightName, new Highlight(props.range))
  place()
  // Re-measure once the browser has laid the card out, so a card near the
  // window edge cannot end up taller than the space the first pass measured.
  requestAnimationFrame(place)
  void nextTick(() => input.value?.focus({ preventScroll: true }))
  window.addEventListener('scroll', place, true)
  window.addEventListener('resize', place)
  window.addEventListener('pointermove', moveDrag)
  window.addEventListener('pointerup', endDrag)
  document.addEventListener('keydown', onEscape, true)
  if (panel.value) {
    resizeObserver = new ResizeObserver(place)
    resizeObserver.observe(panel.value)
  }
})

watch(() => props.context.selectedText, () => {
  userPositioned.value = false
  dragging.value = false
  place()
})

onBeforeUnmount(() => {
  stop()
  CSS.highlights?.delete(highlightName)
  resizeObserver?.disconnect()
  window.removeEventListener('scroll', place, true)
  window.removeEventListener('resize', place)
  window.removeEventListener('pointermove', moveDrag)
  window.removeEventListener('pointerup', endDrag)
  document.removeEventListener('keydown', onEscape, true)
})
</script>
<style scoped>
:global(::highlight(annotamd-agent-selection)) {
  background-color: color-mix(in srgb, var(--highlightThemeColor, #4688d7) 25%, transparent);
}

.agent-selection-prompt {
  position: fixed;
  z-index: 1003;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: min(390px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 11px;
  border: 1px solid var(--floatBorderColor);
  border-radius: var(--ui-radius);
  background: var(--floatBgColor, var(--editorBgColor));
  box-shadow: var(--ui-menu-shadow);
  color: var(--ui-text);
  font-size: 13px;
  line-height: 1.45;
  text-align: start;
}

.selection-context, .prompt-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.selection-context {
  flex: none;
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.agent-selection-prompt.is-dragging .selection-context {
  cursor: grabbing;
}

blockquote {
  flex: 1;
  min-width: 0;
  margin: 0;
  padding: 2px 8px;
  overflow: hidden;
  border-inline-start: 2px solid var(--highlightThemeColor, #4688d7);
  color: color-mix(in srgb, currentColor 72%, transparent);
  text-overflow: ellipsis;
  white-space: nowrap;
}

form {
  display: grid;
  gap: 3px;
  flex: none;
  padding: 6px;
  border: 1px solid var(--floatBorderColor);
  border-radius: 8px;
  /* Keep the input and send button visible when the reply scrolls. */
  position: sticky;
  bottom: 0;
  background: var(--floatBgColor, var(--editorBgColor));
}

form:focus-within {
  border-color: var(--highlightThemeColor, #4688d7);
}

textarea {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  max-height: 150px;
  padding: 3px 4px;
  field-sizing: content;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
  color: inherit;
  font: inherit;
}

button {
  display: inline-grid;
  place-items: center;
  min-height: 27px;
  padding: 3px 9px;
  border: 0;
  border-radius: 6px;
  background: color-mix(in srgb, currentColor 7%, transparent);
  color: inherit;
  cursor: pointer;
  font: inherit;
}

button:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
button:focus-visible { outline: 2px solid var(--highlightThemeColor, #4688d7); }
button:disabled { opacity: .4; cursor: default; }
.icon-button { flex-shrink: 0; width: 27px; padding: 0; }
.icon-button svg { width: 15px; height: 15px; }
.close-button { background: transparent; }
.prompt-actions { justify-content: flex-end; }
.prompt-actions span { margin-inline-end: auto; padding-inline-start: 4px; }
.primary-action {
  --action-color: color-mix(in srgb, var(--highlightThemeColor, #2467bf) 72%, black);
  background: var(--action-color);
  color: white;
}
.primary-action:hover { background: color-mix(in srgb, var(--action-color) 90%, black); }
.prompt-error { margin: 0; overflow-wrap: anywhere; color: var(--el-color-danger); }

.prompt-result {
  display: grid;
  gap: 6px;
  min-height: 0;
  padding: 8px 3px 0;
  border-top: 1px solid var(--floatBorderColor);
}

.prompt-result-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 600;
}

.history-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  background: transparent;
  color: color-mix(in srgb, currentColor 72%, transparent);
  font-size: 12px;
  font-weight: 400;
}

.history-toggle svg { width: 12px; height: 12px; }
.history-toggle[aria-expanded='true'] svg { transform: rotate(90deg); }

.prompt-turn {
  display: grid;
  gap: 4px;
  padding-top: 6px;
}

.prompt-turn + .prompt-turn {
  border-top: 1px dashed var(--floatBorderColor);
}

.turn-question {
  margin: 0;
  color: color-mix(in srgb, currentColor 66%, transparent);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.prompt-result .result-status {
  display: flex;
  align-items: center;
  gap: 5px;
  color: color-mix(in srgb, currentColor 72%, transparent);
  font-size: 12px;
  font-weight: 400;
}

.result-status svg { width: 14px; height: 14px; color: var(--highlightThemeColor); }

.result-text {
  max-height: min(32vh, 240px);
  overflow: auto;
  overflow-wrap: anywhere;
}

.result-markdown > :first-child {
  margin-top: 0;
}

.result-markdown > :last-child {
  margin-bottom: 0;
}

.result-markdown :deep(p) {
  margin: 0 0 6px;
}

.result-markdown :deep(ul),
.result-markdown :deep(ol) {
  margin: 4px 0;
  padding-inline-start: 18px;
}

.result-markdown :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.92em;
}

.result-markdown :deep(blockquote) {
  margin: 6px 0;
  padding-inline-start: 8px;
  border-inline-start: 2px solid var(--highlightThemeColor, #4688d7);
  color: color-mix(in srgb, currentColor 78%, transparent);
}

.result-markdown :deep(table) {
  border-collapse: collapse;
}

.result-markdown :deep(th),
.result-markdown :deep(td) {
  padding: 2px 6px;
  border: 1px solid var(--floatBorderColor);
}

.result-code {
  margin: 6px 0 0;
  padding: 8px;
  overflow: auto;
  border-radius: 6px;
  background: color-mix(in srgb, currentColor 8%, transparent);
}

.result-code code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.92em;
}
</style>

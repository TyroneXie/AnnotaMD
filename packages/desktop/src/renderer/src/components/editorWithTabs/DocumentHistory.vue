<template>
  <dialog
    ref="dialog"
    class="document-history"
    aria-labelledby="history-title"
    @close="reset"
  >
    <template v-if="target">
      <header>
        <el-icon :size="17">
          <Clock />
        </el-icon>
        <strong id="history-title">{{ t('documentHistory.title') }}</strong>
        <span
          class="filename"
          :title="target.name"
        >{{ target.name }}</span>
        <button
          class="settings"
          :disabled="busy"
          @click="ipc.send('annotamd::open-setting-window', 'history')"
        >
          <el-icon :size="15">
            <Setting />
          </el-icon>
          {{ t('documentHistory.settings') }}
        </button>
        <button
          class="close"
          :aria-label="t('documentHistory.close')"
          @click="dialog?.close()"
        >
          <el-icon :size="16">
            <Close />
          </el-icon>
        </button>
      </header>
      <p
        v-if="error"
        role="alert"
      >
        {{ t('documentHistory.' + error) }}
      </p>
      <template v-if="!target.path">
        <p>{{ t('documentHistory.unsaved') }}</p>
      </template>
      <template v-else>
        <section>
          <aside>
            <button
              class="button snapshot"
              :disabled="busy || !recording"
              @click="snapshot"
            >
              <el-icon :size="14">
                <Plus />
              </el-icon>
              {{ t('documentHistory.create') }}
            </button>
            <button
              v-for="version in versions.slice(0, visibleCount)"
              :key="version.id"
              class="version"
              :aria-pressed="selected === version.id"
              :disabled="busy"
              @click="select(version.id)"
            >
              <template v-if="version.reason === 'git'">
                <span
                  class="git-subject"
                  :title="version.subject"
                >{{ version.subject }}</span>
                <small>Git · {{ version.id.slice(0, 8) }}</small>
              </template>
              <span v-else>{{ t('documentHistory.' + version.reason) }}</span>
              <time>{{ new Date(version.created).toLocaleString() }}</time>
            </button>
            <button
              v-if="visibleCount < versions.length"
              @click="visibleCount += 100"
            >
              {{ t('documentHistory.more') }}
            </button>
            <button
              v-if="moreGit"
              :disabled="busy"
              @click="run(loadGit)"
            >
              {{ t('documentHistory.moreGit') }}
            </button>
            <p v-if="gitError">
              {{ t('documentHistory.gitError') }}
            </p>
          </aside>
          <main>
            <p v-if="!recording">
              {{ t('documentHistory.disabled') }}
            </p>
            <p v-if="!versions.length && !busy">
              {{ t('documentHistory.empty') }}
            </p>
            <template v-if="previous !== null">
              <nav>
                <div class="view-switch">
                  <button
                    :aria-pressed="!full"
                    @click="full = false"
                  >
                    {{ t('documentHistory.compare') }}
                  </button>
                  <button
                    :aria-pressed="full"
                    @click="full = true"
                  >
                    {{ t('documentHistory.preview') }}
                  </button>
                </div>
                <div
                  v-if="!full"
                  class="legend"
                >
                  <span class="old">{{ t('documentHistory.old') }}</span>
                  <span class="current">{{ t('documentHistory.current') }}</span>
                </div>
              </nav>
              <div
                v-if="full"
                class="history-text preview"
              >
                {{ previous || t('documentHistory.blank') }}
              </div>
              <p v-else-if="!changes.length">
                {{ t('documentHistory.same') }}
              </p>
              <template v-else>
                <article
                  v-for="change in changes.slice(0, visibleChanges)"
                  :key="change.start"
                >
                  <div class="change-heading">
                    <span>{{ t('documentHistory.line', { line: change.line }) }}</span>
                    <button
                      class="restore-part"
                      :disabled="busy || !recording"
                      @click="restoreText(applyHistoryChange(target.current, change))"
                    >
                      <el-icon :size="14">
                        <RefreshLeft />
                      </el-icon>
                      {{ t('documentHistory.part') }}
                    </button>
                  </div>
                  <div
                    v-if="change.replacement"
                    class="history-text minus"
                  >
                    <b>−</b>{{ change.replacement }}
                  </div>
                  <div
                    v-if="change.end > change.start"
                    class="history-text plus"
                  >
                    <b>+</b>{{ target.current.slice(change.start, change.end) }}
                  </div>
                </article>
                <button
                  v-if="visibleChanges < changes.length"
                  @click="visibleChanges += 100"
                >
                  {{ t('documentHistory.more') }}
                </button>
              </template>
            </template>
          </main>
        </section>
        <footer>
          <span>{{ t('documentHistory.hint') }}</span>
          <button
            class="button-primary restore-all"
            :disabled="busy || !recording || previous === null || target.current === previous"
            @click="previous !== null && restoreText(previous)"
          >
            {{ t('documentHistory.whole') }}
          </button>
        </footer>
      </template>
    </template>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Clock, Close, Plus, RefreshLeft, Setting } from '@element-plus/icons-vue'
import type { DocumentVersion, GitVersion } from '@shared/types/documentHistory'
import { useEditorStore } from '@/store/editor'
import { t } from '@/i18n'
import { applyHistoryChange, historyChanges } from './historyDiff'

const props = defineProps<{ restore: (markdown: string) => boolean }>()
const store = useEditorStore()
const ipc = window.electron.ipcRenderer
const dialog = ref<HTMLDialogElement>()
interface HistoryTarget { id: string; path: string; name: string; current: string }
const target = shallowRef<HistoryTarget>()
const versions = shallowRef<(DocumentVersion | GitVersion)[]>([])
const recording = ref(false)
const moreGit = ref(false)
const gitError = ref(false)
const previous = ref<string | null>(null)
const selected = ref<number | string>()
const busy = ref(false)
const error = ref('')
const full = ref(false)
const visibleCount = ref(100)
const visibleChanges = ref(100)
const changes = computed(() => previous.value === null || !target.value
  ? []
  : historyChanges(target.value.current, previous.value))

function reset () {
  if (dialog.value?.open) return
  target.value = undefined
  selected.value = undefined
  versions.value = []
  moreGit.value = gitError.value = false
  previous.value = null
  full.value = busy.value = false
  visibleCount.value = 100
  error.value = ''
}

watch([() => store.currentFile?.id, () => store.currentFile?.pathname], () => {
  if (dialog.value?.open) dialog.value.close()
})

async function run (action: (file: HistoryTarget) => Promise<void>) {
  const file = target.value
  if (!file || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await action(file)
  } catch {
    if (target.value === file) error.value = 'failed'
  } finally {
    if (target.value === file) busy.value = false
  }
}

async function read (file: HistoryTarget, id: number | string) {
  previous.value = null
  selected.value = id
  const text = await ipc.invoke('annotamd::history:read', file.path, id)
  if (target.value !== file) return
  visibleChanges.value = 100
  previous.value = text
}

function select (id: number | string) {
  return run(file => read(file, id))
}

async function loadGit (file: HistoryTarget) {
  const existing = new Set(versions.value.filter(v => v.reason === 'git').map(v => v.id))
  try {
    const commits = await ipc.invoke('annotamd::history:git', file.path, existing.size)
    if (target.value !== file) return
    moreGit.value = commits.length === 100
    versions.value = [...versions.value, ...commits.filter(v => !existing.has(v.id))]
      .sort((a, b) => b.created - a.created)
  } catch {
    if (target.value === file) gitError.value = true
  }
}

async function refresh (file: HistoryTarget) {
  const data = await ipc.invoke('annotamd::history:list', file.path)
  if (target.value !== file) return
  recording.value = data.limits.enabled
  versions.value = data.versions
  previous.value = null
  selected.value = undefined
  moreGit.value = gitError.value = false
  await loadGit(file)
  if (target.value === file && versions.value[0]) await read(file, versions.value[0].id)
}

const stop = ipc.on('annotamd::history:open', () => {
  if (!dialog.value || dialog.value.open) return
  reset()
  store.flushActiveEditor()
  const file = store.currentFile
  if (!file) return
  target.value = { path: file.pathname || '', id: file.id, name: file.filename, current: file.markdown }
  dialog.value.showModal()
  if (file.pathname) void run(refresh)
})
const stopChanges = ipc.on('annotamd::history:changed', (_, limits) => {
  recording.value = limits.enabled
  if (!dialog.value?.open || !target.value?.path) return
  // Retention changes may remove older local snapshots. Preserve the preview
  // and any paginated Git results when the selected version still exists.
  void run(async file => {
    const data = await ipc.invoke('annotamd::history:list', file.path)
    if (target.value !== file) return
    const commits = versions.value.filter(version => version.reason === 'git')
    versions.value = [...data.versions, ...commits].sort((a, b) => b.created - a.created)
    if (versions.value.some(version => version.id === selected.value)) return
    previous.value = null
    selected.value = undefined
    if (versions.value[0]) await read(file, versions.value[0].id)
  })
})
onUnmounted(() => {
  stop()
  stopChanges()
})

function current (file: HistoryTarget): boolean {
  if (target.value !== file || !dialog.value?.open) return false
  store.flushActiveEditor()
  const active = store.currentFile
  if (active?.id === file.id && active.pathname === file.path && active.markdown === file.current) return true
  error.value = 'stale'
  return false
}

function snapshot () {
  return run(async file => {
    if (!current(file)) return
    const id = await ipc.invoke('annotamd::history:snapshot', file.path, file.current, 'manual')
    if (target.value !== file) return
    if (id === null) error.value = 'backupFailed'
    else await refresh(file)
  })
}

function restoreText (markdown: string) {
  return run(async file => {
    if (!current(file)) return
    const backup = await ipc.invoke('annotamd::history:snapshot', file.path, file.current, 'restore')
    if (!current(file)) return
    if (backup === null) error.value = 'backupFailed'
    else if (!props.restore(markdown)) error.value = 'useSource'
    else dialog.value?.close()
  })
}
</script>

<style scoped>
.document-history {
  width: min(940px, 94vw);
  height: min(680px, 88vh);
  margin: auto;
  padding: 0;
  color: var(--ui-text);
  background: var(--ui-paper);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  box-shadow: var(--ui-menu-shadow);
  font: 13px/1.5 var(--ui-font-family);
  user-select: text;
}
.document-history[open] { display: flex; flex-direction: column; }
.document-history::backdrop { background: var(--el-overlay-color-lighter); }
header, footer, nav, .change-heading { display: flex; align-items: center; gap: 8px; }
header, footer { padding: 10px 16px; }
header { border-bottom: 1px solid var(--ui-divider); }
strong { font: 600 14px/1.5 var(--ui-font-family); color: var(--ui-ink); }
strong { flex: none; }
.filename { flex: 1; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
footer { border-top: 1px solid var(--ui-divider); justify-content: space-between; gap: 16px; }
.filename, time, p, footer span, .change-heading span { color: var(--ui-muted); font-size: 12px; }
p { line-height: 1.65; margin: 16px; }
[role=alert] { color: var(--el-color-danger); margin: 8px 16px; }
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 28px;
  padding: 4px 9px;
  flex: none;
  border-radius: var(--ui-control-radius);
  font: 500 12px/1.5 var(--ui-font-family);
  user-select: none;
}
button:not(.button, .button-primary) {
  border: 0;
  color: var(--ui-text);
  background: transparent;
  cursor: pointer;
}
button:disabled { opacity: .45; cursor: not-allowed; }
button:not(.button, .button-primary, :disabled):hover { background: var(--ui-hover); }
button:focus-visible { outline: 2px solid var(--annotamd-blue); outline-offset: 1px; }
button.button-primary { min-height: 32px; padding: 6px 14px; font-size: 13px; }
button.close { width: 28px; padding: 0; }
section { display: grid; grid-template-columns: min(218px, 33%) minmax(0, 1fr); flex: 1; min-height: 0; }
aside, main { overflow: auto; }
aside { padding: 12px 10px; border-right: 1px solid var(--ui-divider); background: var(--ui-panel); }
aside button { width: 100%; }
.snapshot { min-height: 32px; margin-bottom: 10px; }
.version { display: grid; justify-content: start; gap: 3px; margin-bottom: 3px; padding: 9px 11px; text-align: left; font-size: 13px; }
aside button.version[aria-pressed=true] { background: var(--ui-selected); color: var(--ui-ink); font-weight: 600; }
time { font-weight: 400; font-variant-numeric: tabular-nums; }
main { padding: 0 16px 16px; }
nav { justify-content: space-between; flex-wrap: wrap; position: sticky; top: 0; z-index: 1; padding: 12px 0; background: var(--ui-paper); }
.view-switch { display: flex; gap: 2px; padding: 3px; border-radius: var(--ui-radius); background: var(--ui-control); }
.view-switch button { min-height: 26px; padding: 3px 12px; color: var(--ui-muted); }
.view-switch button[aria-pressed=true] { background: var(--ui-paper); color: var(--ui-ink); box-shadow: var(--ui-control-shadow); }
article { margin-bottom: 12px; overflow: hidden; border: 1px solid var(--ui-divider); border-radius: var(--ui-radius); }
.change-heading { justify-content: space-between; background: var(--ui-panel); padding: 3px 6px 3px 12px; }
.history-text { display: flex; gap: 10px; font: 13px/1.6 "SFMono-Regular", Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; padding: 6px 12px; }
.history-text b { user-select: none; }
.minus { background: color-mix(in srgb, #ef4444 10%, transparent); }
.plus { background: color-mix(in srgb, #22c55e 11%, transparent); }
.minus b { color: var(--el-color-danger); }
.plus b { color: var(--annotamd-green); }
.preview { display: block; padding: 0; }
small { font-size: 11px; color: var(--ui-muted); }
.legend { display: flex; gap: 12px; font-size: 12px; color: var(--ui-muted); }
.legend span { display: inline-flex; align-items: center; gap: 5px; }
.legend span::before { content: ''; width: 8px; height: 8px; border-radius: 2px; background: var(--annotamd-green); }
.legend .old::before { background: var(--el-color-danger); }
.git-subject { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; max-width: 100%; }
.version { grid-template-columns: minmax(0, 1fr); }
</style>

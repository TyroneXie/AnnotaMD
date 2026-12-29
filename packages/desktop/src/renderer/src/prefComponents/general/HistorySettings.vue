<template>
  <compound id="document-history">
    <template #head>
      <h6 class="title">
        {{ t('documentHistory.title') }}
      </h6>
    </template>
    <template #children>
      <p
        v-if="failed"
        role="alert"
      >
        {{ t('documentHistory.settingsError') }}
      </p>
      <template v-if="limits && saved">
        <bool
          :description="t('documentHistory.enabled')"
          :bool="limits.enabled"
          :disable="busy"
          :notes="t('documentHistory.coverage')"
          :on-change="toggle"
        />
        <number-range
          :description="t('documentHistory.days')"
          :min="1"
          :max="365"
          :value="limits.days"
          :disable="busy"
          :on-change="value => limits && (limits.days = value)"
        />
        <number-range
          :description="t('documentHistory.size')"
          :min="1"
          :max="4096"
          :value="limits.mib"
          :disable="busy"
          :on-change="value => limits && (limits.mib = value)"
        />
        <div class="history-row">
          <span class="notes">{{ t('documentHistory.retention') }}</span>
          <el-button
            class="apply-limits"
            size="small"
            :disabled="busy || (limits.days === saved.days && limits.mib === saved.mib)"
            @click="apply"
          >
            {{ t('documentHistory.apply') }}
          </el-button>
        </div>
        <div class="history-row">
          <div>
            {{ t('documentHistory.folders') }}
            <span class="notes">{{ t('documentHistory.folderHint') }}</span>
          </div>
          <el-button
            size="small"
            class="add-folder"
            :disabled="busy || !saved.enabled"
            @click="updateFolder()"
          >
            {{ t('documentHistory.addFolder') }}
          </el-button>
        </div>
        <div
          v-for="folder in folders"
          :key="folder.path"
          class="history-row folder"
        >
          <div>
            <div
              class="path"
              :title="folder.path"
            >
              {{ folder.path }}
            </div>
            <span
              class="notes"
              :class="folder.status"
            >{{ t('documentHistory.' + folder.status) }}</span>
          </div>
          <el-button
            size="small"
            :disabled="busy"
            @click="updateFolder(folder.path)"
          >
            {{ t('documentHistory.removeFolder') }}
          </el-button>
        </div>
      </template>
    </template>
  </compound>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { HistoryLimits, WatchedFolder } from '@shared/types/documentHistory'
import Compound from '../common/compound/index.vue'
import Bool from '../common/bool/index.vue'
import NumberRange from '../common/range/index.vue'

const { t } = useI18n()
const ipc = window.electron.ipcRenderer
const limits = ref<HistoryLimits>()
const saved = ref<HistoryLimits>()
const folders = ref<WatchedFolder[]>([])
const busy = ref(false)
const failed = ref(false)
let disposed = false
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined

async function refreshFolders (path?: string | null) {
  if (disposed) return
  clearTimeout(timer)
  const request = ++generation
  let list: WatchedFolder[]
  if (path === null) list = await ipc.invoke('annotamd::history:add-folder')
  else if (path) list = await ipc.invoke('annotamd::history:remove-folder', path)
  else list = await ipc.invoke('annotamd::history:folders')
  if (generation !== request) return
  folders.value = list
  if (list.some(folder => folder.status === 'scanning')) {
    timer = setTimeout(() => {
      void refreshFolders().catch(() => { failed.value = true })
    }, 750)
  }
}

async function run (action: () => Promise<void>) {
  if (busy.value) return
  failed.value = false
  busy.value = true
  try {
    await action()
  } catch {
    failed.value = true
    if (saved.value && limits.value) limits.value.enabled = saved.value.enabled
  } finally {
    busy.value = false
  }
}

onMounted(() => run(async () => {
  saved.value = await ipc.invoke('annotamd::history:settings')
  limits.value = { ...saved.value }
  await refreshFolders()
}))

onUnmounted(() => {
  disposed = true
  generation++
  clearTimeout(timer)
})

function updateFolder (path?: string) {
  return run(() => refreshFolders(path ?? null))
}

function toggle (enabled: boolean) {
  if (!limits.value || !saved.value) return
  limits.value.enabled = enabled
  // A switch change must never commit a partial edit to the retention limits.
  const next = { ...saved.value, enabled }
  return run(async () => {
    await ipc.invoke('annotamd::history:configure', next)
    saved.value = next
    await refreshFolders()
  })
}

function apply () {
  if (!limits.value) return
  const next = { ...limits.value }
  return run(async () => {
    await ipc.invoke('annotamd::history:configure', next)
    saved.value = next
  })
}
</script>

<style scoped>
#document-history { scroll-margin-top: 14px; }
.history-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.history-row > div { min-width: 0; }
.history-row .el-button { flex: none; }
.path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[role=alert], .notes.error { color: var(--el-color-danger); }
</style>

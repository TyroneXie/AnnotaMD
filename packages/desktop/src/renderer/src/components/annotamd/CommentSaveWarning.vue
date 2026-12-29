<template>
  <div
    v-if="error"
    class="comment-save-warning"
    role="alert"
  >
    {{ t(error === 'conflict' ? 'annotamd.comments.saveConflict' : 'annotamd.comments.saveFailed') }}
    <button
      type="button"
      @click="store.persistFile(filePath)"
    >
      {{ t('annotamd.agentWorkspace.retryMessage') }}
    </button>
    <button
      v-if="error === 'conflict'"
      type="button"
      @click="reload"
    >
      {{ t('annotamd.comments.discardAndReload') }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAnnotaMDCommentsStore } from '@/store/annotamdComments'

const props = defineProps<{ filePath: string }>()
const { t } = useI18n()
const store = useAnnotaMDCommentsStore()
const error = computed(() => store.saveErrors[props.filePath])
const reload = async (): Promise<void> => {
  const path = props.filePath
  await store.loadForFile(path, store.markdownByFile[path] ?? '', true).catch(() => {
    store.saveErrors[path] = 'failed'
  })
}
</script>

<style scoped>
.comment-save-warning {
  padding: 8px 12px;
  color: var(--ui-text);
  background: var(--notificationWarningBg);
  font-size: 13px;
}
button {
  color: inherit;
  text-decoration: underline;
  cursor: pointer;
}
</style>

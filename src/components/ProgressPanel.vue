<script setup lang="ts">
import type { Progress } from '../utils/pipeline'

defineProps<{
  progress: Progress | null
}>()
</script>

<template>
  <div v-if="progress" class="progress-panel">
    <div class="progress-header">
      <strong>{{ progress.phaseName }}</strong>
      <span v-if="progress.message" class="progress-message">{{ progress.message }}</span>
    </div>

    <div v-if="progress.total > 0" class="progress-bar-wrap">
      <div
        class="progress-bar-fill"
        :style="{ width: `${(progress.done / progress.total) * 100}%` }"
      />
    </div>
    <div class="progress-stats">
      <span v-if="progress.total > 0">
        {{ progress.done }} / {{ progress.total }}
      </span>
      <span v-if="progress.failed > 0" class="failed">未找到: {{ progress.failed }}</span>
    </div>
  </div>
  <div v-else class="progress-panel">
    <div class="progress-header"><strong>等待开始...</strong></div>
  </div>
</template>

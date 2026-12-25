<script setup lang="ts">
import type { VersionMatchResult } from '../types/modpack'

defineProps<{
  rankings: VersionMatchResult[]
  modCount: number
  selected: VersionMatchResult | null
}>()
defineEmits<{
  choose: [r: VersionMatchResult]
}>()
</script>

<template>
  <div v-if="rankings.length === 0" class="empty">
    未能在可用模组的版本支持交集内找到任何候选版本。尝试放宽版本范围，或检查 API 是否可访问。
  </div>

  <div v-else class="rank-list">
    <div
      v-for="(r, idx) in rankings"
      :key="r.targetMinecraftVersion"
      class="rank-item"
      :class="{ selected: selected?.targetMinecraftVersion === r.targetMinecraftVersion }"
      @click="$emit('choose', r)"
    >
      <div class="rank-index">#{{ idx + 1 }}</div>
      <div class="rank-body">
        <div class="rank-version">{{ r.targetMinecraftVersion }}</div>
        <div class="rank-support">
          支持
          <span class="support-count ok">{{ r.supportedCount }}</span>
          / {{ modCount }}
          <span v-if="r.unsupportedCount > 0" class="unsupport-count">
            （{{ r.unsupportedCount }} 个不支持）
          </span>
        </div>
        <div class="support-bar">
          <div
            class="support-bar-fill ok"
            :style="{ width: `${(r.supportedCount / modCount) * 100}%` }"
          />
        </div>
      </div>
      <div v-if="idx === 0" class="rank-badge">★ 最佳</div>
    </div>
  </div>
</template>

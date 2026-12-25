<script setup lang="ts">
import { ref, computed } from 'vue'
import type { VersionMatchResult } from '../types/modpack'

const props = defineProps<{
  target: VersionMatchResult
  modCount: number
}>()
defineEmits<{
  generate: []
}>()

const expanded = ref(false)

const removedCount = computed(() => props.target.unsupportedCount)
const removed = computed(() => props.target.unsupportedMods)
</script>

<template>
  <div class="finalize-panel">
    <p>
      将生成面向 Minecraft
      <strong>{{ target.targetMinecraftVersion }}</strong> 的整合包，
      保留 <strong>{{ target.supportedCount }}</strong> 个模组，移除 <strong>{{ removedCount }}</strong> 个不兼容的模组。
    </p>

    <details
      v-if="removedCount > 0"
      class="removed-list"
      :open="expanded"
      @toggle="expanded = ($event.target as HTMLDetailsElement).open"
    >
      <summary>
        查看将被移除的 {{ removedCount }} 个模组
      </summary>
      <ul>
        <li v-for="m in removed" :key="m.fileName">
          <code>{{ m.fileName }}</code>
          <span v-if="m.modrinthGameVersions && m.modrinthGameVersions.length > 0" class="hint">
            （该模组支持: {{ m.modrinthGameVersions.join(', ') }}）
          </span>
          <span v-else class="hint">（未能查询到版本信息）</span>
        </li>
      </ul>
    </details>

    <button class="primary-btn" @click="$emit('generate')">
      ✨ 生成新整合包 manifest
    </button>
  </div>
</template>

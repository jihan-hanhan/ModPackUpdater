<script setup lang="ts">
defineProps<{
  min: string
  max: string
}>()
const emit = defineEmits<{
  'update:min': [v: string]
  'update:max': [v: string]
}>()

const quickRanges = [
  { label: '跳过版本范围，让程序自由匹配', min: '', max: '' },
  { label: '1.20.x 系列', min: '1.20', max: '1.20.99' },
  { label: '1.21.x 系列', min: '1.21', max: '1.21.99' },
  { label: '1.19 - 1.21', min: '1.19', max: '1.21' },
]

function applyRange(q: { min: string; max: string }) {
  emit('update:min', q.min)
  emit('update:max', q.max)
}
</script>

<template>
  <div class="range-row">
    <label>
      最低版本
      <input
        type="text"
        placeholder="如 1.20.1（留空=不限）"
        :value="min"
        @input="emit('update:min', ($event.target as HTMLInputElement).value)"
      />
    </label>
    <span class="range-sep">—</span>
    <label>
      最高版本
      <input
        type="text"
        placeholder="如 1.21.3（留空=不限）"
        :value="max"
        @input="emit('update:max', ($event.target as HTMLInputElement).value)"
      />
    </label>
  </div>
  <div class="quick-ranges">
    <button
      v-for="q in quickRanges"
      :key="q.label"
      class="chip-btn"
      type="button"
      @click="applyRange(q)"
    >
      {{ q.label }}
    </button>
  </div>
</template>

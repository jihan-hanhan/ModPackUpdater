<script setup lang="ts">
import { ref } from 'vue'
import JSZip from 'jszip'
import { readManifestFromZip } from '../utils/zipHandler'

type FileType = 'modrinth' | 'curseforge' | 'unknown'
type ZipType = InstanceType<typeof JSZip>

interface ZipPayload {
  isZip: true
  content: string
  zip: ZipType
  manifestPath: string
  fileName: string
}
interface JsonPayload {
  isZip: false
  content: string
  fileName: string
}
export type UploadResult = ZipPayload | JsonPayload

const emit = defineEmits<{
  loaded: [payload: UploadResult, type: FileType]
}>()

const dragOver = ref(false)
const error = ref('')

function detectType(obj: Record<string, unknown>): FileType {
  if (
    obj.formatVersion !== undefined &&
    obj.game &&
    Array.isArray(obj.files)
  ) {
    return 'modrinth'
  }
  if (
    obj.manifestType === 'minecraftModpack' ||
    obj.manifestVersion !== undefined
  ) {
    return 'curseforge'
  }
  return 'unknown'
}

async function handleFiles(files: FileList | null) {
  error.value = ''
  if (!files || files.length === 0) return
  const file = files[0]
  const lower = file.name.toLowerCase()

  try {
    if (lower.endsWith('.zip')) {
      const result = await readManifestFromZip(file)
      const obj = JSON.parse(result.manifestContent)
      const type = detectType(obj)
      emit(
        'loaded',
        {
          isZip: true,
          content: result.manifestContent,
          zip: result.zip,
          manifestPath: result.manifestPath,
          fileName: file.name,
        },
        type,
      )
      if (type === 'unknown') {
        error.value = 'zip 中 manifest 格式无法识别'
      }
    } else {
      const text = await file.text()
      const obj = JSON.parse(text)
      const type = detectType(obj)
      emit('loaded', { isZip: false, content: text, fileName: file.name }, type)
      if (type === 'unknown') {
        error.value = '文件格式无法识别（不是 Modrinth index.json 也不是 CurseForge manifest.json）'
      }
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}

function onDrop(e: DragEvent) {
  dragOver.value = false
  if (e.dataTransfer?.files) handleFiles(e.dataTransfer.files)
}

const pastedJson = ref('')
function onPasteSubmit() {
  if (!pastedJson.value.trim()) return
  try {
    const obj = JSON.parse(pastedJson.value)
    const type = detectType(obj)
    emit('loaded', { isZip: false, content: pastedJson.value, fileName: 'pasted.json' }, type)
    if (type === 'unknown') {
      error.value = '粘贴的 JSON 格式无法识别'
    }
  } catch {
    error.value = '粘贴的内容不是有效的 JSON'
  }
}
</script>

<template>
  <div
    class="dropzone"
    :class="{ active: dragOver }"
    @dragover.prevent="dragOver = true"
    @dragleave.prevent="dragOver = false"
    @drop.prevent="onDrop"
  >
    <input
      type="file"
      accept=".json,.zip"
      id="file-input"
      @change="handleFiles(($event.target as HTMLInputElement).files)"
      hidden
    />
    <label for="file-input" class="dropzone-inner">
      <span class="big-icon">📤</span>
      <span class="dropzone-title">拖拽或点击上传整合包文件</span>
      <span class="dropzone-sub">
        支持 .zip（整合包压缩包，内部含 manifest.json / modrinth.index.json）
        <br />
        或直接上传 .json
      </span>
    </label>
  </div>

  <div class="paste-row">
    <textarea
      v-model="pastedJson"
      placeholder="或者在此直接粘贴 JSON 内容..."
      rows="4"
    />
    <button class="secondary-btn" :disabled="!pastedJson.trim()" @click="onPasteSubmit">
      解析粘贴内容
    </button>
  </div>

  <div v-if="error" class="error">⚠ {{ error }}</div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import JSZip from 'jszip'
import FileUploader, { type UploadResult } from './components/FileUploader.vue'
import VersionRangePicker from './components/VersionRangePicker.vue'
import ProgressPanel from './components/ProgressPanel.vue'
import VersionRankings from './components/VersionRankings.vue'
import FinalizePanel from './components/FinalizePanel.vue'
import type { PipelineResult, Progress, ZipContext } from './utils/pipeline'
import { runPipeline, finalizeUpdatedPack } from './utils/pipeline'
import type { VersionMatchResult, UpdatedModpackResult } from './types/modpack'
import { writeManifestToZip } from './utils/zipHandler'
import { detectLoader, type LoaderId } from './utils/generator'

const THEME_KEY = 'modupdater-theme'

const isDark = ref(false)

function applyTheme(dark: boolean) {
  isDark.value = dark
  if (dark) {
    document.documentElement.dataset.theme = 'dark'
  } else {
    delete document.documentElement.dataset.theme
  }
}

function toggleTheme() {
  const next = !isDark.value
  applyTheme(next)
  try {
    localStorage.setItem(THEME_KEY, next ? 'dark' : 'light')
  } catch {
    // localStorage 不可用时忽略
  }
}

onMounted(() => {
  try {
    applyTheme(localStorage.getItem(THEME_KEY) === 'dark')
  } catch {
    applyTheme(false)
  }
})

const fileContent = ref<string>('')
const fileName = ref<string>('')
const fileType = ref<'modrinth' | 'curseforge' | 'unknown' | null>(null)
const uploadIsZip = ref(false)
const uploadZip = ref<JSZip | null>(null)
const uploadManifestPath = ref('')

const rangeMin = ref('')
const rangeMax = ref('')
const curseforgeApiKey = ref('')
const pipeline = ref<PipelineResult | null>(null)
const progress = ref<Progress | null>(null)
const genProgress = ref<{ processed: number; total: number; updated: number; skipped: number } | null>(null)
const errorMsg = ref('')
const selectedTarget = ref<VersionMatchResult | null>(null)
const finalResult = ref<UpdatedModpackResult | null>(null)
const running = ref(false)
const generating = ref(false)

// 加载器选择 —— 先从原 manifest 推断
const autoDetectedLoader = ref<LoaderId | null>(null)
const targetLoader = ref<LoaderId | ''>('')

function onFileLoaded(payload: UploadResult, type: 'modrinth' | 'curseforge' | 'unknown') {
  fileContent.value = payload.content
  fileName.value = payload.fileName
  fileType.value = type
  uploadIsZip.value = payload.isZip
  uploadZip.value = payload.isZip ? payload.zip : null
  uploadManifestPath.value = payload.isZip ? payload.manifestPath : ''
  pipeline.value = null
  finalResult.value = null
  selectedTarget.value = null
  errorMsg.value = ''
  genProgress.value = null

  // 推断加载器
  try {
    const obj = JSON.parse(payload.content)
    if (obj.dependencies) {
      autoDetectedLoader.value = detectLoader(obj.dependencies)
      // 默认用原加载器，也让用户能切
      if (!targetLoader.value) {
        targetLoader.value = autoDetectedLoader.value ?? ''
      }
    } else {
      autoDetectedLoader.value = null
    }
  } catch {
    autoDetectedLoader.value = null
  }
}

async function startAnalysis() {
  if (!fileContent.value) {
    errorMsg.value = '请先上传整合包文件'
    return
  }
  running.value = true
  errorMsg.value = ''
  finalResult.value = null
  selectedTarget.value = null
  genProgress.value = null
  try {
    let zipContext: ZipContext | undefined
    if (uploadIsZip.value && uploadZip.value) {
      zipContext = {
        zip: uploadZip.value,
        manifestPath: uploadManifestPath.value,
        zipFileName: fileName.value,
      }
    }
    pipeline.value = await runPipeline(fileContent.value, {
      rangeMin: rangeMin.value || undefined,
      rangeMax: rangeMax.value || undefined,
      curseforgeApiKey: curseforgeApiKey.value || undefined,
      zipContext,
      onProgress: (p) => {
        progress.value = p
      },
    })
    selectedTarget.value = pipeline.value?.bestResult ?? null
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : String(e)
  } finally {
    running.value = false
  }
}

function chooseTarget(result: VersionMatchResult) {
  selectedTarget.value = result
  finalResult.value = null
}

async function generateNewPack() {
  if (!pipeline.value || !selectedTarget.value) return
  generating.value = true
  errorMsg.value = ''
  genProgress.value = { processed: 0, total: 0, updated: 0, skipped: 0 }
  try {
    const loader: LoaderId | null =
      targetLoader.value || autoDetectedLoader.value
    finalResult.value = await finalizeUpdatedPack(
      pipeline.value,
      selectedTarget.value,
      {
        targetLoader: loader,
        onProgress: (processed, total, updated, skipped) => {
          genProgress.value = { processed, total, updated, skipped }
        },
      },
    )
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : String(e)
  } finally {
    generating.value = false
  }
}

function baseDownloadName() {
  return fileName.value.replace(/\.(json|zip)$/i, '') || 'modpack'
}

function downloadManifest() {
  if (!finalResult.value) return
  const json = JSON.stringify(finalResult.value.newManifest, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  const suffix =
    pipeline.value?.type === 'modrinth' ? 'modrinth.index.json' : 'manifest.json'
  a.download = `${baseDownloadName()}-${finalResult.value.targetMinecraftVersion}-${suffix}`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

async function downloadNewZip() {
  if (!finalResult.value || !pipeline.value?.zipContext) return
  const ctx = pipeline.value.zipContext
  const blob = await writeManifestToZip(ctx.zip, ctx.manifestPath, finalResult.value.newManifest)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${baseDownloadName()}-${finalResult.value.targetMinecraftVersion}.zip`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function downloadReport() {
  if (!finalResult.value) return
  const detailLines = finalResult.value.matchDetails.map((d) => {
    const mark = d.status === 'ok' ? '✓' : d.status === 'dep_mismatch' ? '✗' : '?'
    const versions = d.currentGameVersions?.join(', ') ?? '未查询'
    const renamed =
      d.newFileName && d.newFileName !== d.fileName ? ` -> ${d.newFileName}` : ''
    return `${mark} ${d.fileName}${renamed}  (index=${d.index}, 支持: ${versions})`
  })

  const txt = [
    `整合包迁移报告`,
    `原始文件: ${fileName.value}`,
    `目标 Minecraft 版本: ${finalResult.value.targetMinecraftVersion}`,
    `目标加载器: ${targetLoader.value || autoDetectedLoader.value || '(未指定)'}`,
    `移除模组数: ${finalResult.value.removedMods.length}`,
    ``,
    `=== 移除的模组 ===`,
    ...finalResult.value.removedMods.map((n) => `  - ${n}`),
    ``,
    `=== 各模组状态 ===`,
    ...detailLines,
    ``,
    `说明:`,
    `  ✓  该模组已在目标 MC + 目标加载器下找到可用版本并更新了下载源`,
    `  ✗  该模组没有覆盖目标 MC 版本的匹配版本，条目被移除`,
    `  ?  该模组在 Modrinth 上未找到对应条目，或没有 project_id，无法自动更新`,
  ].join('\n')

  const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `modpack-migration-report.txt`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div id="top" class="site-shell">
    <header class="site-header">
      <div class="header-inner">
        <a class="site-brand" href="#top">
          ModUpdater <em>整合包迁移助手</em>
        </a>
        <nav class="site-menu">
          <a href="#upload">上传</a>
          <a href="#target">迁移目标</a>
          <a v-if="pipeline" href="#rankings">版本推荐</a>
          <a v-if="selectedTarget && pipeline" href="#generate">生成整合包</a>
        </nav>
        <button
          class="theme-toggle"
          type="button"
          :title="isDark ? '切换到浅色模式' : '切换到深色模式'"
          :aria-label="isDark ? '切换到浅色模式' : '切换到深色模式'"
          @click="toggleTheme"
        >
          {{ isDark ? '☀' : '☾' }}
        </button>
      </div>
    </header>

    <div class="site-body">
      <aside class="sidebar sidebar-left">
        <div class="sidebar-card profile">
          <div class="profile-avatar">⚙️</div>
          <h3 class="profile-name">ModUpdater</h3>
          <p class="profile-desc">
            跨 Minecraft 版本的整合包迁移助手，纯本地运行，无需后端。
          </p>
          <div class="profile-tags">
            <span>Modrinth</span>
            <span>CurseForge</span>
            <span>Vue 3</span>
          </div>
        </div>

        <div class="sidebar-card">
          <h4 class="sidebar-title">当前状态</h4>
          <ul class="sidebar-links">
            <li>文件：{{ fileName || '未上传' }}</li>
            <li>
              类型：
              {{
                fileType === 'modrinth'
                  ? 'Modrinth index.json'
                  : fileType === 'curseforge'
                    ? 'CurseForge manifest.json'
                    : fileType === 'unknown'
                      ? '未知'
                      : '—'
              }}
            </li>
            <li>原加载器：{{ autoDetectedLoader || '未知' }}</li>
            <li v-if="pipeline">模组数：{{ pipeline.enrichedMods.length }}</li>
            <li v-if="selectedTarget">
              目标版本：{{ selectedTarget.targetMinecraftVersion }}
            </li>
          </ul>
        </div>
      </aside>

      <main class="site-main">
        <article id="upload" class="post-block">
          <div class="post-meta">STEP 01</div>
          <h2 class="post-title">上传整合包文件</h2>
          <div class="post-body">
            <FileUploader @loaded="onFileLoaded" />
            <div v-if="fileType" class="file-badge" :class="fileType">
              识别为：{{
                fileType === 'modrinth'
                  ? 'Modrinth index.json'
                  : fileType === 'curseforge'
                    ? 'CurseForge manifest.json'
                    : '未知类型'
              }}
              <span v-if="uploadIsZip" class="zip-tag">
                （来自 zip 压缩包，可直接下载新 zip）
              </span>
            </div>
            <div v-if="autoDetectedLoader" class="loader-badge">
              原加载器：<strong>{{ autoDetectedLoader }}</strong>
            </div>
          </div>
        </article>

        <article id="target" class="post-block">
          <div class="post-meta">STEP 02</div>
          <h2 class="post-title">指定迁移目标</h2>
          <div class="post-body">
            <div class="target-row">
              <div class="target-col">
                <label>
                  目标 Minecraft 版本范围（可选）
                  <VersionRangePicker v-model:min="rangeMin" v-model:max="rangeMax" />
                </label>
              </div>

              <div class="target-col">
                <label>
                  目标加载器
                  <select v-model="targetLoader">
                    <option value="">自动（按原整合包）</option>
                    <option value="fabric">Fabric</option>
                    <option value="forge">Forge</option>
                    <option value="neoforge">NeoForge</option>
                    <option value="quilt">Quilt</option>
                  </select>
                </label>
                <small class="hint">选"自动"时按原整合包的加载器保留</small>
              </div>
            </div>

            <div class="api-key-row">
              <label title="CurseForge 模组如果查不到 Modrinth 上的条目，可以用 API Key 来补充查询">
                CurseForge API Key（可选）
                <input
                  v-model="curseforgeApiKey"
                  type="password"
                  placeholder="留空则只使用 Modrinth API"
                />
              </label>
            </div>
            <button
              class="primary-btn"
              :disabled="!fileContent || running"
              @click="startAnalysis"
            >
              {{ running ? '查询中...' : '开始分析' }}
            </button>
            <div v-if="errorMsg" class="error">⚠ {{ errorMsg }}</div>
          </div>
        </article>

        <article v-if="progress || running" class="post-block">
          <div class="post-meta">STEP 03</div>
          <h2 class="post-title">查询进度</h2>
          <div class="post-body">
            <ProgressPanel :progress="progress" />
          </div>
        </article>

        <article v-if="pipeline" id="rankings" class="post-block">
          <div class="post-meta">STEP 04</div>
          <h2 class="post-title">推荐的 Minecraft 版本排序</h2>
          <div class="post-body">
            <VersionRankings
              :rankings="pipeline.versionRankings"
              :modCount="pipeline.enrichedMods.length"
              :selected="selectedTarget"
              @choose="chooseTarget"
            />
          </div>
        </article>

        <article v-if="selectedTarget && pipeline" id="generate" class="post-block">
          <div class="post-meta">STEP 05</div>
          <h2 class="post-title">生成更新后的整合包</h2>
          <div class="post-body">
            <FinalizePanel
              :target="selectedTarget"
              :modCount="pipeline.enrichedMods.length"
              @generate="generateNewPack"
            />
            <div v-if="generating || genProgress" class="gen-progress">
              <div class="gen-progress-text">
                {{ generating ? '正在去 Modrinth 上选每个模组的新版本...' : '生成完成' }}
                <span v-if="genProgress">
                  已处理 {{ genProgress.processed }}/{{ genProgress.total }}
                  · 更新成功 <span class="ok">{{ genProgress.updated }}</span>
                  · 跳过 <span class="warn">{{ genProgress.skipped }}</span>
                </span>
              </div>
              <div v-if="generating && genProgress && genProgress.total > 0" class="progress-bar-wrap">
                <div
                  class="progress-bar-fill updating"
                  :style="{ width: `${(genProgress.processed / genProgress.total) * 100}%` }"
                />
              </div>
            </div>

            <div v-if="finalResult" class="result-actions">
              <button
                v-if="uploadIsZip && pipeline.zipContext"
                class="success-btn"
                @click="downloadNewZip"
              >
                📦 下载完整的更新后 ZIP
              </button>
              <button class="secondary-btn" @click="downloadManifest">
                ⬇ 仅下载新的 manifest JSON
              </button>
              <button class="secondary-btn" @click="downloadReport">
                📄 下载迁移报告 TXT
              </button>
              <p class="hint">
                这一步生成的 JSON 里，每个保留模组的 <code>downloads[0]</code>、
                <code>hashes.sha1/sha512</code>、<code>fileSize</code> 都是新的——
                启动器按 URL 下载时会拿到正确版本的 jar。
              </p>
            </div>
          </div>
        </article>
      </main>

      <aside class="sidebar sidebar-right">
        <div class="sidebar-card">
          <h4 class="sidebar-title">目录</h4>
          <ul class="toc-list">
            <li><a href="#upload">上传整合包文件</a></li>
            <li><a href="#target">指定迁移目标</a></li>
            <li v-if="progress || running"><a href="#top">查询进度</a></li>
            <li v-if="pipeline"><a href="#rankings">推荐的版本排序</a></li>
            <li v-if="selectedTarget && pipeline"><a href="#generate">生成更新后的整合包</a></li>
          </ul>
        </div>
      </aside>
    </div>

    <footer class="site-footer">
      <p>数据来源：Modrinth API · CurseForge API</p>
    </footer>
  </div>
</template>

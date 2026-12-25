import { CurseForgeClient } from '../api/curseforge'
import { enrichModsWithModrinthInfo } from '../api/modrinth'
import {
  parseAnyManifest,
  extractModrinthMods,
  extractCurseMods,
} from './parser'
import { findBestVersions } from './versionMatcher'
import type {
  ModpackType,
  ParsedModInfo,
  VersionMatchResult,
  ModrinthManifest,
  CurseManifest,
} from '../types/modpack'

import type JSZip from 'jszip'

export interface ZipContext {
  zip: JSZip
  /** manifest 文件在 zip 内的相对路径（用于回写） */
  manifestPath: string
  /** zip 原始文件名 */
  zipFileName: string
}

export interface PipelineResult {
  type: ModpackType
  originalManifest: ModrinthManifest | CurseManifest
  /** 已通过 API 补全游戏版本支持情况的模组 */
  enrichedMods: ParsedModInfo[]
  /** 候选 MC 版本排序 */
  versionRankings: VersionMatchResult[]
  /** 计算出的最佳版本 */
  bestResult: VersionMatchResult | null
  /** 可选：原始 zip 上下文。如果用户上传的是 zip 则有值 */
  zipContext?: ZipContext
}

export interface Progress {
  phase: 'parse' | 'query_modrinth' | 'query_curseforge' | 'match' | 'done'
  phaseName: string
  done: number
  total: number
  failed: number
  message?: string
}

/**
 * 整合包解析 + API 查询 + 版本匹配 一站式流水线
 */
export async function runPipeline(
  fileContent: string,
  options: {
    /** 用户指定的版本范围下限 */
    rangeMin?: string
    /** 用户指定的版本范围上限 */
    rangeMax?: string
    /** CurseForge API Key（可选） */
    curseforgeApiKey?: string
    /** 取消信号 */
    signal?: AbortSignal
    /** 进度回调 */
    onProgress?: (p: Progress) => void
    /** 可选：zip 上下文。如果用户上传的是 zip，请传入 */
    zipContext?: ZipContext
  } = {},
): Promise<PipelineResult> {
  const { rangeMin, rangeMax, curseforgeApiKey, signal, onProgress, zipContext } = options

  // ============ 1. 解析 ============
  onProgress?.({
    phase: 'parse',
    phaseName: '解析整合包文件',
    done: 0,
    total: 0,
    failed: 0,
  })

  const { type, manifest } = parseAnyManifest(fileContent)

  let mods: ParsedModInfo[] = []
  if (type === 'modrinth') {
    mods = extractModrinthMods(manifest as ModrinthManifest)
  } else if (type === 'curseforge') {
    mods = extractCurseMods(manifest as CurseManifest)
  }

  onProgress?.({
    phase: 'parse',
    phaseName: '解析整合包文件',
    done: mods.length,
    total: mods.length,
    failed: 0,
    message: `共解析出 ${mods.length} 个必选模组`,
  })

  // ============ 2. 查询 API ============
  // 优先用 Modrinth（开放 CORS，稳定）
  onProgress?.({
    phase: 'query_modrinth',
    phaseName: '从 Modrinth 查询模组版本支持',
    done: 0,
    total: mods.length,
    failed: 0,
  })

  const modrinthResult = await enrichModsWithModrinthInfo(
    mods,
    (done: number, total: number, failed: number) => {
      onProgress?.({
        phase: 'query_modrinth',
        phaseName: '从 Modrinth 查询模组版本支持',
        done,
        total,
        failed,
      })
    },
    signal,
  )
  mods = modrinthResult.mods

  // 对没查到 Modrinth 信息的 CurseForge 模组，尝试用 CurseForge API 补充
  if (type === 'curseforge' && curseforgeApiKey) {
    const client = new CurseForgeClient({ apiKey: curseforgeApiKey })
    const needCurse = mods.filter(
      (m) => !m.modrinthGameVersions || m.modrinthGameVersions.length === 0,
    )
    if (needCurse.length > 0) {
      onProgress?.({
        phase: 'query_curseforge',
        phaseName: '从 CurseForge 补充查询',
        done: 0,
        total: needCurse.length,
        failed: 0,
      })
      await client.enrichModsWithCurseInfo(
        needCurse,
        (done: number, total: number, failed: number) => {
          onProgress?.({
            phase: 'query_curseforge',
            phaseName: '从 CurseForge 补充查询',
            done,
            total,
            failed,
          })
        },
      )
    }
  }

  // ============ 3. 版本匹配 ============
  onProgress?.({
    phase: 'match',
    phaseName: '计算最佳 Minecraft 版本',
    done: 0,
    total: 0,
    failed: 0,
  })

  const versionRankings = findBestVersions(mods, rangeMin, rangeMax, { topN: 10 })
  const bestResult = versionRankings[0] ?? null

  onProgress?.({
    phase: 'done',
    phaseName: '完成',
    done: mods.length,
    total: mods.length,
    failed: 0,
    message: bestResult
      ? `最佳版本: ${bestResult.targetMinecraftVersion} (支持 ${bestResult.supportedCount}/${mods.length})`
      : '未能找到合适的版本',
  })

  return {
    type,
    originalManifest: manifest,
    enrichedMods: mods,
    versionRankings,
    bestResult,
    zipContext,
  }
}

/**
 * 基于流水线结果生成新整合包（真正更新下载源）
 * 需要额外传入 targetLoader 才能去 Modrinth 上选正确版本
 */
export async function finalizeUpdatedPack(
  pipeline: PipelineResult,
  targetResult: VersionMatchResult,
  options: {
    targetLoader?: import('../api/modrinth').LoaderId | null
    signal?: AbortSignal
    onProgress?: (processed: number, total: number, updated: number, skipped: number) => void
  } = {},
) {
  const { generateUpdatedModpackAsync } = await import('./generator')
  const result = await generateUpdatedModpackAsync(
    pipeline.originalManifest,
    pipeline.type,
    targetResult,
    options,
  )
  // 将新的 manifest 写回 zip 上下文，确保下载的 zip 与报告一致
  if (pipeline.zipContext) {
    const { setManifestInZip } = await import('./zipHandler')
    setManifestInZip(
      pipeline.zipContext.zip,
      pipeline.zipContext.manifestPath,
      result.newManifest,
    )
  }
  return result
}

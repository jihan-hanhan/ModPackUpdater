import type {
  ModrinthManifest,
  CurseManifest,
  ModrinthManifestFile,
  ModpackType,
  ParsedModInfo,
  VersionMatchResult,
  UpdatedModpackResult,
} from '../types/modpack'
import {
  fetchModrinthProjectVersions,
  pickBestMatchingVersion,
  pickPrimaryFile,
  compareMinecraftVersion,
  type LoaderId,
} from '../api/modrinth'

export type { LoaderId }

/**
 * 从原 Modrinth manifest.dependencies 推断目标加载器
 * 优先级：neoforge > forge > fabric-loader > quilt-loader
 */
export function detectLoader(
  dependencies: Record<string, string>,
): LoaderId | null {
  if (dependencies.neoforge) return 'neoforge'
  if (dependencies.forge) return 'forge'
  if (dependencies['fabric-loader']) return 'fabric'
  if (dependencies['quilt-loader']) return 'quilt'
  return null
}

/**
 * 基于匹配结果和原 manifest，**真正去 Modrinth 拿每个模组的新版本**后生成新 manifest
 *
 * 这是上一版"只删条目不更新下载源"的完整版。
 * 对每个保留的模组：
 *   1. 有 modrinthProjectId → 拉全项目版本 → 用 targetMC + targetLoader 选最佳
 *   2. 没 modrinthProjectId → 保留原 entry（启动器自己处理或手动替换）
 */
export async function generateUpdatedModpackAsync(
  original: ModrinthManifest | CurseManifest,
  type: ModpackType,
  matchResult: VersionMatchResult,
  options: {
    /** 希望迁移到的加载器 */
    targetLoader?: LoaderId | null
    /** 用于取消 */
    signal?: AbortSignal
    /** 进度回调 */
    onProgress?: (processed: number, total: number, updated: number, skipped: number) => void
  } = {},
): Promise<UpdatedModpackResult> {
  const { supportedMods, unsupportedMods, targetMinecraftVersion } = matchResult
  const { targetLoader, signal, onProgress } = options

  const removedMods = unsupportedMods.map((m) => m.fileName)

  // 构造 matchDetails（status 为后续 update 状态）
  const matchDetails = [
    ...matchResult.supportedMods.map((m) => ({
      index: m.index,
      fileName: m.fileName,
      status: 'ok' as 'ok' | 'no_version_found' | 'dep_mismatch',
      currentGameVersions: m.modrinthGameVersions,
    })),
    ...matchResult.unsupportedMods.map((m) => ({
      index: m.index,
      fileName: m.fileName,
      status:
        !m.modrinthGameVersions || m.modrinthGameVersions.length === 0
          ? ('no_version_found' as const)
          : ('dep_mismatch' as const),
      currentGameVersions: m.modrinthGameVersions,
    })),
  ].sort((a, b) => a.index - b.index)

  // ==== 真正去更新每个模组的下载源 ====
  let updated = 0
  let skipped = 0
  const total = supportedMods.length

  // 拿每个 mod 的新版本（并发 6）
  const projectVersionsCache = new Map<string, Awaited<ReturnType<typeof fetchModrinthProjectVersions>>>()

  async function updateOneMod(mod: ParsedModInfo, index: number) {
    if (!mod.modrinthProjectId) {
      skipped++
      onProgress?.(index + 1, total, updated, skipped)
      return
    }

    let versions = projectVersionsCache.get(mod.modrinthProjectId)
    if (!versions) {
      try {
        if (signal?.aborted) return
        versions = await fetchModrinthProjectVersions(mod.modrinthProjectId, signal)
        projectVersionsCache.set(mod.modrinthProjectId, versions)
      } catch {
        skipped++
        onProgress?.(index + 1, total, updated, skipped)
        return
      }
    }

    const chosenLoader = targetLoader ?? detectLoader((original as ModrinthManifest).dependencies ?? {})
    if (!chosenLoader) {
      // 没 loader 信息就跳过
      skipped++
      onProgress?.(index + 1, total, updated, skipped)
      return
    }

    const best = pickBestMatchingVersion(versions, targetMinecraftVersion, chosenLoader)
    if (!best) {
      skipped++
      onProgress?.(index + 1, total, updated, skipped)
      return
    }

    // 用新版本改写 mod 的 entry 引用
    // 我们不会直接改 rawFile（原对象），而是生成新对象
    const primary = pickPrimaryFile(best)
    mod.modrinthVersionId = best.id
    // best.game_versions 是这个具体版本支持的（窄范围）
    // 我们不覆盖 modrinthGameVersions（Phase 2 已填了全范围）
    // 但我们把"最终选中的版本"的元数据挂到 mod 上，生成器会用
    // 为了避免改 ParsedModInfo 类型，这里用一个内部约定：带 __updated 标记
    ;(mod as ParsedModInfo & {
      __updated?: true
      __newPrimaryFile?: typeof primary
      __newVersionId?: string
    }).__updated = true
    ;(mod as ParsedModInfo & { __newPrimaryFile?: typeof primary }).__newPrimaryFile = primary
    ;(mod as ParsedModInfo & { __newVersionId?: string }).__newVersionId = best.id

    updated++
    onProgress?.(index + 1, total, updated, skipped)
  }

  // 并发 8 个
  const CONCURRENCY = 8
  let cursor = 0
  const worker = async () => {
    while (cursor < total) {
      const i = cursor++
      await updateOneMod(supportedMods[i], i)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, total) }, worker),
  )

  // ==== 生成新 manifest ====
  let newManifest: ModrinthManifest | CurseManifest
  if (type === 'modrinth') {
    newManifest = generateNewModrinthManifest(
      original as ModrinthManifest,
      supportedMods,
      targetMinecraftVersion,
      targetLoader,
    )
  } else {
    newManifest = generateNewCurseManifest(
      original as CurseManifest,
      supportedMods,
      targetMinecraftVersion,
    )
  }

  // 更新 matchDetails 状态
  for (const d of matchDetails) {
    if (d.status === 'ok') {
      const mod = supportedMods.find((m) => m.index === d.index)
      if (mod && (mod as ParsedModInfo & { __updated?: boolean }).__updated) {
        d.status = 'ok'
      } else if (!mod || !mod.modrinthProjectId) {
        // 没找到 modrinth 条目 —— 无法更新下载源
        d.status = 'no_version_found'
      } else {
        // 有 project_id 但没选到匹配版本
        d.status = 'dep_mismatch'
      }
    }
  }

  return {
    targetMinecraftVersion,
    newManifest,
    removedMods,
    matchDetails,
  }
}

function generateNewModrinthManifest(
  original: ModrinthManifest,
  supportedMods: ParsedModInfo[],
  targetVersion: string,
  targetLoader?: LoaderId | null,
): ModrinthManifest {
  // 先构建 path → modInfo 的 map
  const modMap = new Map<string, ParsedModInfo>()
  for (const m of supportedMods) modMap.set(m.fileName, m)

  // 同时保留 optional 文件
  const newFiles: ModrinthManifestFile[] = []
  for (const f of original.files) {
    if (f.env?.client === 'optional' || f.env?.client === 'unsupported') {
      // 可选的直接保留原 entry
      newFiles.push({ ...f })
      continue
    }
    const mod = modMap.get(f.path)
    if (!mod) continue // 不支持的跳过

    const primary = (mod as ParsedModInfo & { __newPrimaryFile?: any }).__newPrimaryFile
    if (primary) {
      // 用新下载源
      newFiles.push({
        ...f,
        downloads: [primary.url],
        hashes: {
          sha1: primary.hashes.sha1,
          sha512: primary.hashes.sha512,
        },
        fileSize: primary.size,
        // path 保持原文件名；如果 primary.filename 不同（少见）我们也不换路径
        // 让启动器自己按 url 下载成 primary.filename
        //（Modrinth 官方安装器不依赖 path 里的文件名，只按 downloads[0] 存）
      })
    } else {
      // 没拿到新的就保留原 entry（用户之后可能手动下载替换）
      newFiles.push({ ...f })
    }
  }

  const newManifest: ModrinthManifest = {
    ...original,
    files: newFiles,
    versionId: `${original.versionId}-${targetVersion}${targetLoader ? '-' + targetLoader : ''}`,
    dependencies: {
      ...original.dependencies,
      minecraft: targetVersion,
      // 如果明确指定了 targetLoader，写入正确的 loader 依赖
      ...(targetLoader === 'neoforge' ? { neoforge: original.dependencies.neoforge ?? '0.0.0' } : {}),
      ...(targetLoader === 'forge' ? { forge: original.dependencies.forge ?? '0.0.0' } : {}),
      ...(targetLoader === 'fabric' ? { 'fabric-loader': original.dependencies['fabric-loader'] ?? '0.0.0' } : {}),
      ...(targetLoader === 'quilt' ? { 'quilt-loader': original.dependencies['quilt-loader'] ?? '0.0.0' } : {}),
    },
  }

  return newManifest
}

function generateNewCurseManifest(
  original: CurseManifest,
  supportedMods: ParsedModInfo[],
  targetVersion: string,
): CurseManifest {
  const keptProjectIds = new Set(
    supportedMods.map((m) => (m.rawFile as { projectID?: number }).projectID).filter(
      (x): x is number => typeof x === 'number',
    ),
  )

  const newFiles = original.files.filter((f) => {
    if (!f.required) return true
    return keptProjectIds.has(f.projectID)
  })

  return {
    ...original,
    minecraft: {
      ...original.minecraft,
      version: targetVersion,
    },
    files: newFiles,
    version: `${original.version}-updated-${targetVersion}`,
  }
}

// 重新 export compareMinecraftVersion 方便复用
export { compareMinecraftVersion }

// 为旧的同步入口保留（已废弃），会调用 async 版本 —— 仅用于类型签名
// 实际上调用方应该用 generateUpdatedModpackAsync
export function generateUpdatedModpack(
  _original: ModrinthManifest | CurseManifest,
  _type: ModpackType,
  _matchResult: VersionMatchResult,
): never {
  throw new Error(
    'generateUpdatedModpack 已废弃，请改用 generateUpdatedModpackAsync（它会真正更新下载源）',
  )
}

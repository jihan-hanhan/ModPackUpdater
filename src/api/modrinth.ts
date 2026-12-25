import type {
  ModrinthVersionApiResponse,
  ParsedModInfo,
  ModrinthFileApiResponse,
} from '../types/modpack'

const MODRINTH_BASE = 'https://api.modrinth.com/v2'

/** 一次并发数（避免被 Modrinth 限流） */
const CONCURRENCY = 6

export type LoaderId =
  | 'fabric'
  | 'forge'
  | 'neoforge'
  | 'quilt'
  | 'legacy-fabric'

/**
 * 批量通过 sha1 查询 Version 列表（使用 POST /v2/version_files）
 */
export async function fetchModrinthFilesBatch(
  sha1List: string[],
  signal?: AbortSignal,
): Promise<Record<string, ModrinthVersionApiResponse>> {
  if (sha1List.length === 0) return {}
  if (sha1List.length > 100) {
    throw new Error('Modrinth 批量请求一次最多 100 个')
  }
  const res = await fetch(`${MODRINTH_BASE}/version_files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      algorithm: 'sha1',
      hashes: sha1List,
    }),
    signal,
  })
  if (!res.ok) {
    throw new Error(`Modrinth 文件批量 API 错误 ${res.status}: ${await res.text()}`)
  }
  return res.json()
}

/** 单文件 sha1 fallback */
export async function fetchModrinthFileByHash(
  sha1: string,
  signal?: AbortSignal,
): Promise<ModrinthVersionApiResponse> {
  const res = await fetch(
    `${MODRINTH_BASE}/version_file/${sha1}?algorithm=sha1`,
    { signal },
  )
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(`Modrinth 未找到 sha1=${sha1} 对应的文件`)
    }
    throw new Error(`Modrinth API 错误 ${res.status}: ${await res.text()}`)
  }
  return res.json()
}

/**
 * 获取 Modrinth 项目的所有版本
 */
export async function fetchModrinthProjectVersions(
  projectId: string,
  signal?: AbortSignal,
): Promise<ModrinthVersionApiResponse[]> {
  const res = await fetch(
    `${MODRINTH_BASE}/project/${projectId}/version`,
    { signal },
  )
  if (!res.ok) {
    throw new Error(`Modrinth API 错误 ${res.status}: ${await res.text()}`)
  }
  return res.json()
}

/** 从 Version.files[] 找出 primary file（或第一个） */
export function pickPrimaryFile(v: ModrinthVersionApiResponse): ModrinthFileApiResponse {
  return v.files.find((f) => f.primary) ?? v.files[0]
}

/**
 * 核心能力：为给定 project 在目标 MC 版本 + 目标加载器下选出"最新可用的 release 版本"
 * 筛选逻辑（按优先级降序尝试）：
 *   1. version_type === 'release' && game_versions 包含 targetMC && loaders 包含 targetLoader
 *   2. 同上，但允许 beta
 *   3. 任何版本，只要 game_versions 包含 targetMC && loaders 包含 targetLoader
 * 在每组里取 date_published 最新的那个
 *
 * 返回 null 表示找不到匹配
 */
export function pickBestMatchingVersion(
  versions: ModrinthVersionApiResponse[],
  targetMC: string,
  targetLoader: LoaderId,
): ModrinthVersionApiResponse | null {
  const filterV = (typeFilter: 'release' | 'beta' | 'any') => {
    let candidates = versions.filter(
      (v) =>
        v.game_versions.includes(targetMC) &&
        v.loaders.includes(targetLoader),
    )
    if (typeFilter !== 'any') {
      candidates = candidates.filter((v) => v.version_type === typeFilter)
    }
    // 按 date_published 降序（最新的排前）
    candidates.sort(
      (a, b) =>
        new Date(b.date_published).getTime() -
        new Date(a.date_published).getTime(),
    )
    return candidates[0] ?? null
  }

  return (
    filterV('release') ||
    filterV('beta') ||
    filterV('any') ||
    null
  )
}

/** 带 API 调用的完整版本选择：project_id → 拉全量版本 → 选最佳 */
export async function pickProjectBestMatchingVersion(
  projectId: string,
  targetMC: string,
  targetLoader: LoaderId,
  signal?: AbortSignal,
): Promise<ModrinthVersionApiResponse | null> {
  try {
    const versions = await fetchModrinthProjectVersions(projectId, signal)
    return pickBestMatchingVersion(versions, targetMC, targetLoader)
  } catch {
    return null
  }
}

/**
 * 合并全项目 MC 版本全集（Phase 2 用）
 * 包含 release / beta / alpha 所有版本类型：
 * 新 MC 版本刚发布时，很多模组只先发 beta/alpha，不能因此误判为不支持
 */
function mergeProjectGameVersions(
  versions: ModrinthVersionApiResponse[],
): string[] {
  const set = new Set<string>()
  for (const v of versions) {
    for (const gv of v.game_versions) {
      if (/^\d+\.\d+(\.\d+)?$/.test(gv)) {
        set.add(gv)
      }
    }
  }
  // 新版本在前，方便展示
  return Array.from(set).sort((a, b) => compareMinecraftVersion(b, a))
}

/** 带并发限制的 promise map */
async function pLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const next = async (): Promise<void> => {
    while (cursor < items.length) {
      const i = cursor++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, next),
  )
  return results
}

export async function enrichModsWithModrinthInfo(
  mods: ParsedModInfo[],
  onProgress?: (done: number, total: number, failed: number) => void,
  signal?: AbortSignal,
): Promise<{ mods: ParsedModInfo[]; failedCount: number }> {
  let failed = 0
  const total = mods.length

  // ========== Phase 1: sha1 → project_id ==========
  const modsWithSha1 = mods.filter((m) => m.sha1)
  const modsWithoutSha1 = mods.filter((m) => !m.sha1)

  const BATCH = 100
  for (let i = 0; i < modsWithSha1.length; i += BATCH) {
    if (signal?.aborted) throw new Error('已取消')
    const batch = modsWithSha1.slice(i, i + BATCH)
    const sha1s = batch.map((m) => m.sha1!)

    let responseMap: Record<string, ModrinthVersionApiResponse> = {}
    try {
      responseMap = await fetchModrinthFilesBatch(sha1s, signal)
    } catch {
      responseMap = {}
      for (const m of batch) {
        try {
          const v = await fetchModrinthFileByHash(m.sha1!, signal)
          responseMap[m.sha1!] = v
        } catch {
          // 忽略
        }
      }
    }

    for (const mod of batch) {
      const matched = responseMap[mod.sha1!]
      if (matched) {
        mod.modrinthProjectId = matched.project_id
        mod.modrinthVersionId = matched.id
        // 先占位，Phase 2 覆盖
        mod.modrinthGameVersions = matched.game_versions || []
      } else {
        failed++
      }
    }
  }

  // ========== Phase 2: 全项目版本合并 ==========
  const projectIds = Array.from(
    new Set(modsWithSha1.map((m) => m.modrinthProjectId).filter(Boolean) as string[]),
  )

  let phase2Done = 0
  const projectVersionCache = new Map<string, ModrinthVersionApiResponse[]>()
  await pLimit(projectIds, CONCURRENCY, async (pid) => {
    if (signal?.aborted) return
    try {
      const versions = await fetchModrinthProjectVersions(pid, signal)
      projectVersionCache.set(pid, versions)
      // 同时写合并后的 game_versions
      const merged = mergeProjectGameVersions(versions)
      for (const mod of modsWithSha1) {
        if (mod.modrinthProjectId === pid) {
          mod.modrinthGameVersions = merged
        }
      }
    } catch {
      // 失败就保留窄范围
    }
    phase2Done++
    onProgress?.(modsWithSha1.length + phase2Done + modsWithoutSha1.length, total + projectIds.length, failed)
  })

  onProgress?.(total, total, failed)

  return { mods, failedCount: failed }
}

/**
 * Minecraft 版本比较器（标准升序）
 * a > b 返回正数，a < b 返回负数，相等返回 0
 */
export function compareMinecraftVersion(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0)
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va !== vb) return va - vb
  }
  return 0
}

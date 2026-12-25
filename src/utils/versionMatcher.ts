import type { ParsedModInfo, VersionMatchResult } from '../types/modpack'
import { compareMinecraftVersion } from '../api/modrinth'

/**
 * 将 "1.20.1" 这样的字符串转换为可比较的 tuple
 */
export function versionToTuple(v: string): [number, number, number] {
  const parts = v.split('.').map((x) => parseInt(x, 10) || 0)
  while (parts.length < 3) parts.push(0)
  return [parts[0], parts[1], parts[2]]
}

/**
 * 判断 version 是否在 [minVersion, maxVersion] 范围内（闭区间）
 * 支持任意顺序
 */
export function isVersionInRange(
  version: string,
  rangeMin: string,
  rangeMax: string,
): boolean {
  const v = versionToTuple(version)
  const lo = versionToTuple(rangeMin)
  const hi = versionToTuple(rangeMax)
  // 先排序 range 边界
  const lower = compareVersion(lo, hi) <= 0 ? lo : hi
  const higher = compareVersion(lo, hi) <= 0 ? hi : lo
  return compareVersion(v, lower) >= 0 && compareVersion(v, higher) <= 0
}

function compareVersion(
  a: [number, number, number],
  b: [number, number, number],
): number {
  if (a[0] !== b[0]) return a[0] - b[0]
  if (a[1] !== b[1]) return a[1] - b[1]
  return a[2] - b[2]
}

/**
 * 从给定列表中提取所有形如 "X.Y" 或 "X.Y.Z" 的 Minecraft 版本
 */
export function extractMinecraftVersions(mods: ParsedModInfo[]): string[] {
  const set = new Set<string>()
  for (const m of mods) {
    for (const gv of m.modrinthGameVersions ?? []) {
      if (/^\d+\.\d+(\.\d+)?$/.test(gv)) {
        set.add(gv)
      }
    }
  }
  return Array.from(set).sort(compareMinecraftVersion)
}

/**
 * 核心算法：给定一个模组列表（每个模组已知道其支持的 game_versions），
 * 在指定的版本范围内，尝试从高到低遍历所有可能的 MC 版本，
 * 找到"支持模组数量最多"的那个版本。
 *
 * @param mods 已完成 API 查询、带有 modrinthGameVersions 的模组列表
 * @param rangeMin 用户指定的最低版本（可为空）
 * @param rangeMax 用户指定的最高版本（可为空）
 * @param options
 *   - topN: 返回前 N 个最好的版本
 *   - existingVersions: 如果已经知道要检查哪些版本，直接用它（更快）
 */
export function findBestVersions(
  mods: ParsedModInfo[],
  rangeMin?: string,
  rangeMax?: string,
  options: {
    topN?: number
  } = {},
): VersionMatchResult[] {
  const { topN = 5 } = options

  // 收集所有候选 MC 版本
  let candidates = extractMinecraftVersions(mods)

  // 应用版本范围过滤
  if (rangeMin || rangeMax) {
    candidates = candidates.filter((v) => {
      if (rangeMin && !isVersionInRange(v, rangeMin, rangeMin)) {
        // rangeMin 自身总是保留
        if (!isVersionInRange(v, rangeMin, rangeMax || rangeMin)) return false
      }
      if (rangeMax && !isVersionInRange(v, rangeMax, rangeMax)) {
        if (!isVersionInRange(v, rangeMin || rangeMax, rangeMax)) return false
      }
      if (rangeMin && rangeMax) {
        return isVersionInRange(v, rangeMin, rangeMax)
      } else if (rangeMin) {
        return compareMinecraftVersion(v, rangeMin) <= 0 // v <= rangeMin (降序里 rangeMin 是较小者)
      } else if (rangeMax) {
        return compareMinecraftVersion(v, rangeMax) >= 0
      }
      return true
    })
  }

  // 如果完全没有候选版本（所有模组都没查出版本支持，或过滤后为空），
  // 返回空列表
  if (candidates.length === 0) return []

  // 对每个候选版本，计算匹配度
  const results: VersionMatchResult[] = []
  for (const mcVer of candidates) {
    const supported: ParsedModInfo[] = []
    const unsupported: ParsedModInfo[] = []
    for (const mod of mods) {
      const gv = mod.modrinthGameVersions
      if (gv && gv.includes(mcVer)) {
        supported.push(mod)
      } else {
        unsupported.push(mod)
      }
    }
    results.push({
      targetMinecraftVersion: mcVer,
      supportedCount: supported.length,
      unsupportedCount: unsupported.length,
      supportedMods: supported,
      unsupportedMods: unsupported,
    })
  }

  // 排序：支持数多优先，其次版本号新
  results.sort((a, b) => {
    if (b.supportedCount !== a.supportedCount)
      return b.supportedCount - a.supportedCount
    return compareMinecraftVersion(b.targetMinecraftVersion, a.targetMinecraftVersion)
  })

  return results.slice(0, topN)
}

/**
 * 简化接口：直接返回单个最佳版本及详情
 */
export function findBestVersion(
  mods: ParsedModInfo[],
  rangeMin?: string,
  rangeMax?: string,
): VersionMatchResult | null {
  return findBestVersions(mods, rangeMin, rangeMax, { topN: 1 })[0] ?? null
}

import type {
  CurseForgeModFile,
  CurseForgeMod,
  ParsedModInfo,
} from '../types/modpack'

/**
 * CurseForge API 客户端
 * 注意：CurseForge 新 API (api.curseforge.com) 需要 API Key，
 * 且服务器对浏览器端 CORS 有限制，推荐通过 Vite proxy 转发。
 *
 * 如果你没有 API Key，可以在 https://console.curseforge.com/ 免费申请。
 */

export interface CurseForgeClientOptions {
  apiKey?: string
  /** 代理前缀，例如 '/curse-proxy'，会把请求转发到 CurseForge */
  proxyPrefix?: string
}

export class CurseForgeClient {
  private baseUrl: string
  public readonly headers: Record<string, string>

  constructor(options: CurseForgeClientOptions = {}) {
    this.baseUrl = options.proxyPrefix ?? 'https://api.curseforge.com'
    this.headers = {
      Accept: 'application/json',
      ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
    }
  }

  async fetch<T>(path: string, signal?: AbortSignal): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : '/' + path}`
    const res = await fetch(url, { headers: this.headers, signal })
    if (!res.ok) {
      throw new Error(`CurseForge API 错误 ${res.status}: ${await res.text()}`)
    }
    const json = await res.json()
    return json.data as T
  }

  /** 获取指定模组的所有文件版本 */
  async getModFiles(
    modId: number,
    signal?: AbortSignal,
  ): Promise<CurseForgeModFile[]> {
    return this.fetch<CurseForgeModFile[]>(`/v1/mods/${modId}/files`, signal)
  }

  /** 获取模组信息，含 latestFiles */
  async getMod(modId: number, signal?: AbortSignal): Promise<CurseForgeMod> {
    return this.fetch<CurseForgeMod>(`/v1/mods/${modId}`, signal)
  }

  /**
   * 给 ParsedModInfo 补全 CurseForge 的游戏版本信息
   * 需要每个 mod 有 curseProjectId
   */
  async enrichModsWithCurseInfo(
    mods: ParsedModInfo[],
    onProgress?: (done: number, total: number, failed: number) => void,
    signal?: AbortSignal,
  ): Promise<{ mods: ParsedModInfo[]; failedCount: number }> {
    let failed = 0
    const total = mods.length
    let done = 0

    for (const mod of mods) {
      if (!mod.curseProjectId) {
        done++
        onProgress?.(done, total, failed)
        continue
      }
      try {
        const modInfo = await this.getMod(mod.curseProjectId, signal)
        const gameVersions = new Set<string>()
        for (const f of modInfo.latestFiles ?? []) {
          for (const gv of f.gameVersions ?? []) {
            // 只保留形如 "1.20.1" 的游戏版本号，排除 "Forge"、"Fabric" 之类
            if (/^\d+\.\d+(\.\d+)?$/.test(gv)) {
              gameVersions.add(gv)
            }
          }
        }
        mod.modrinthGameVersions = Array.from(gameVersions)
      } catch {
        failed++
      }
      done++
      onProgress?.(done, total, failed)
    }

    return { mods, failedCount: failed }
  }
}

/** 判断 CurseForge client 是否可用（有 API Key 或使用 proxy） */
export function isCurseForgeUsable(client: CurseForgeClient): boolean {
  return !!client.headers['x-api-key']
}

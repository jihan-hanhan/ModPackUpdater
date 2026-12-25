import type {
  ModrinthManifest,
  CurseManifest,
  ModpackType,
  ParsedModInfo,
} from '../types/modpack'

export function detectModpackType(json: Record<string, unknown>): ModpackType {
  if (json.formatVersion !== undefined && json.files && Array.isArray(json.files)) {
    // Modrinth index.json 有 formatVersion, game, files, dependencies
    if ('dependencies' in json || 'game' in json) return 'modrinth'
  }
  if (
    json.manifestType === 'minecraftModpack' ||
    json.manifestVersion !== undefined
  ) {
    return 'curseforge'
  }
  return 'unknown'
}

export function parseModrinthManifest(raw: string): ModrinthManifest {
  const obj = JSON.parse(raw)
  const type = detectModpackType(obj)
  if (type !== 'modrinth') {
    throw new Error('不是有效的 Modrinth index.json 文件')
  }
  return obj as ModrinthManifest
}

export function parseCurseManifest(raw: string): CurseManifest {
  const obj = JSON.parse(raw)
  const type = detectModpackType(obj)
  if (type !== 'curseforge') {
    throw new Error('不是有效的 CurseForge manifest.json 文件')
  }
  return obj as CurseManifest
}

export function parseAnyManifest(raw: string): {
  type: ModpackType
  manifest: ModrinthManifest | CurseManifest
} {
  const obj = JSON.parse(raw)
  const type = detectModpackType(obj)
  if (type === 'unknown') {
    throw new Error('无法识别整合包类型：既不是 Modrinth index.json 也不是 CurseForge manifest.json')
  }
  return { type, manifest: obj as ModrinthManifest | CurseManifest }
}

/** 从 Modrinth index.json 提取所有非可选/非 unsupported 的 mod 文件 */
export function extractModrinthMods(manifest: ModrinthManifest): ParsedModInfo[] {
  const results: ParsedModInfo[] = []
  manifest.files.forEach((file, i) => {
    // 跳过可选文件（env.client 为 optional 或 unsupported 的）
    if (file.env?.client === 'unsupported') return
    if (file.env?.client === 'optional') return
    // 跳过被禁用的模组（Modrinth 整合包规范中在文件名后加 .disabled）
    if (file.path.toLowerCase().endsWith('.disabled')) return

    results.push({
      index: i,
      fileName: file.path,
      rawFile: file,
      knownUrl: file.downloads?.[0],
      sha1: file.hashes?.sha1,
    })
  })
  return results
}

/** 从 CurseForge manifest.json 提取所有 required 的 mod */
export function extractCurseMods(manifest: CurseManifest): ParsedModInfo[] {
  return manifest.files
    .filter((f) => f.required)
    .map((file, i) => ({
      index: i,
      fileName: file.fileName,
      rawFile: file,
      knownUrl: file.url,
      curseProjectId: file.projectID,
    }))
}

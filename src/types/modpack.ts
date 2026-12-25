// ================== Modrinth ==================

export interface ModrinthManifestFile {
  path: string
  hashes: {
    sha1: string
    sha512: string
  }
  env?: {
    client?: 'required' | 'optional' | 'unsupported'
    server?: 'required' | 'optional' | 'unsupported'
  }
  downloads: string[]
  fileSize: number
}

export interface ModrinthManifest {
  formatVersion: number
  game: string
  versionId: string
  name: string
  summary?: string
  files: ModrinthManifestFile[]
  dependencies: Record<string, string>
}

// ================== CurseForge ==================

export interface CurseManifestHash {
  algo: number
  value: string
}

export interface CurseManifestFile {
  projectID: number
  fileID: number
  fileName: string
  url?: string
  required: boolean
  hashes?: CurseManifestHash[]
}

export interface CurseModLoader {
  id: string
  primary: boolean
}

export interface CurseManifestMinecraft {
  version: string
  modLoaders: CurseModLoader[]
}

export interface CurseManifest {
  manifestType: string
  manifestVersion: number
  name: string
  version: string
  author: string
  minecraft: CurseManifestMinecraft
  files: CurseManifestFile[]
  overrides?: string
}

// ================== 统一 ==================

export type ModpackType = 'modrinth' | 'curseforge' | 'unknown'

export interface ParsedModInfo {
  /** 在整合包文件列表中的索引 */
  index: number
  /** 文件路径 (Modrinth) 或文件名 (CurseForge) */
  fileName: string
  /** 原始条目 */
  rawFile: ModrinthManifestFile | CurseManifestFile
  /** 已知的下载 URL */
  knownUrl?: string
  /** sha1 hash (从 Modrinth 获取，或需要计算) */
  sha1?: string
  /** 已通过 API 反查到的 Modrinth 项目 ID */
  modrinthProjectId?: string
  /** 已通过 API 反查到的 Modrinth 版本 ID */
  modrinthVersionId?: string
  /** Modrinth 反查到的版本信息（各 MC 版本支持情况） */
  modrinthGameVersions?: string[]
  /** CurseForge projectID */
  curseProjectId?: number
}

// ================== API 响应 ==================

export interface ModrinthVersionFileApiResponse {
  hashes: {
    sha1: string
    sha512: string
  }
  id: string
  project_id: string
  project_type: string
  version: string
  version_id: string
  version_type: string
  date_published: string
  downloads: number
  file_size: number
  /** 这个 file 对应的版本的 game_versions */
  game_versions?: string[]
  loaders?: string[]
}

export interface ModrinthVersionApiResponse {
  id: string
  project_id: string
  name: string
  version_number: string
  version_type: 'release' | 'beta' | 'alpha'
  date_published: string
  game_versions: string[]
  loaders: string[]
  files: ModrinthFileApiResponse[]
}

export interface ModrinthFileApiResponse {
  hashes: { sha1: string; sha512: string }
  url: string
  filename: string
  primary: boolean
  size: number
}

export interface CurseForgeModFile {
  id: number
  gameId: number
  modId: number
  fileName: string
  downloadUrl: string
  gameVersions: string[]
  loader?: number
}

export interface CurseForgeMod {
  id: number
  name: string
  latestFiles: CurseForgeModFile[]
}

// ================== 匹配结果 ==================

export interface VersionMatchResult {
  targetMinecraftVersion: string
  /** 该 MC 版本下可用的模组数 */
  supportedCount: number
  /** 该 MC 版本下不可用的模组数 */
  unsupportedCount: number
  /** 可用的模组列表 */
  supportedMods: ParsedModInfo[]
  /** 不可用的模组列表 */
  unsupportedMods: ParsedModInfo[]
}

export interface UpdatedModpackResult {
  targetMinecraftVersion: string
  /** 新的整合包 manifest JSON 内容 */
  newManifest: ModrinthManifest | CurseManifest
  /** 需要从原整合包中移除的模组文件名 */
  removedMods: string[]
  /** 版本匹配详情 */
  matchDetails: {
    index: number
    fileName: string
    /** 更新后的新文件路径（仅 status === 'ok' 时有值） */
    newFileName?: string
    status: 'ok' | 'no_version_found' | 'dep_mismatch'
    currentGameVersions?: string[]
  }[]
}

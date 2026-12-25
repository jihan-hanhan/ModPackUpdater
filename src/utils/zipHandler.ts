import JSZip from 'jszip'
import type { ModpackType } from '../types/modpack'

/** CurseForge zip 里的 manifest 路径 */
const CURSE_MANIFEST_PATH = 'manifest.json'
/** Modrinth zip 里的 manifest 路径（注意：实际有时叫 index.json，有时叫 modrinth.index.json） */
const MODRINTH_MANIFEST_CANDIDATES = [
  'modrinth.index.json',
  'index.json',
]

export interface ZipManifestResult {
  /** zip 里包含的 manifest 类型 */
  type: ModpackType
  /** manifest 文件在 zip 内的完整路径（用于后续替换） */
  manifestPath: string
  /** manifest 的 JSON 文本内容 */
  manifestContent: string
  /** 解压出的整个 JSZip 对象（用于后续保存） */
  zip: JSZip
}

/**
 * 从 zip 中读取整合包 manifest
 * 会同时检查 CurseForge (manifest.json) 和 Modrinth (modrinth.index.json / index.json)
 */
export async function readManifestFromZip(
  zipFile: Blob | File | ArrayBuffer,
): Promise<ZipManifestResult> {
  const zip = await JSZip.loadAsync(zipFile)

  // 先找 CurseForge 的 manifest.json
  const curseEntry = zip.file(CURSE_MANIFEST_PATH)
  if (curseEntry) {
    const content = await curseEntry.async('string')
    // 验证确实是 CurseForge manifest
    try {
      const obj = JSON.parse(content)
      if (obj.manifestType === 'minecraftModpack') {
        return {
          type: 'curseforge',
          manifestPath: CURSE_MANIFEST_PATH,
          manifestContent: content,
          zip,
        }
      }
    } catch {
      // 不是有效 JSON，继续尝试
    }
  }

  // 再找 Modrinth 的 index.json
  for (const candidate of MODRINTH_MANIFEST_CANDIDATES) {
    const entry = zip.file(candidate)
    if (entry) {
      const content = await entry.async('string')
      try {
        const obj = JSON.parse(content)
        if (obj.formatVersion !== undefined && (obj.game || obj.dependencies)) {
          return {
            type: 'modrinth',
            manifestPath: candidate,
            manifestContent: content,
            zip,
          }
        }
      } catch {
        // 继续
      }
    }
  }

  // 没找到任何已知 manifest
  const allFiles = Object.keys(zip.files).join(', ')
  throw new Error(
    `zip 中未找到 manifest.json 或 modrinth.index.json。zip 内文件: ${allFiles}`,
  )
}

/**
 * 把新的 manifest JSON 写回 zip（原地更新 zip 对象）
 */
export function setManifestInZip(
  zip: JSZip,
  manifestPath: string,
  newManifest: unknown,
): void {
  zip.file(manifestPath, JSON.stringify(newManifest, null, 2))
}

/**
 * 把新的 manifest JSON 写回 zip，生成更新后的整合包 zip
 */
export async function writeManifestToZip(
  zip: JSZip,
  manifestPath: string,
  newManifest: unknown,
): Promise<Blob> {
  setManifestInZip(zip, manifestPath, newManifest)
  return zip.generateAsync({ type: 'blob' })
}

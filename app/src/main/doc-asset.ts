import path from 'path'

// Extensions that may be streamed to the renderer via docasset://. Markdown
// illustrations and PPTX layout rendering are the consumers; everything else
// keeps using IPC payloads or the system file handler.
export const ASSET_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}

export type DocAssetResolution =
  | { ok: true; absPath: string; mime: string }
  | { ok: false; status: 400 | 403 | 404; reason: string }

/**
 * Pure resolver for `docasset://asset/<encodeURIComponent(absolute path)>`.
 * Only whitelisted extensions inside a mounted source root are reachable.
 */
export function resolveDocAssetRequest(rawUrl: string, allowedRoots: string[]): DocAssetResolution {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return { ok: false, status: 400, reason: '无效的资源地址' }
  }
  if (url.protocol !== 'docasset:' || url.host !== 'asset') {
    return { ok: false, status: 400, reason: '不支持的资源协议' }
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
  } catch {
    return { ok: false, status: 400, reason: '资源路径解码失败' }
  }
  if (!decoded) return { ok: false, status: 400, reason: '缺少文件路径' }
  const absPath = path.resolve(decoded)
  const mime = ASSET_MIME[path.extname(absPath).toLowerCase()]
  if (!mime) return { ok: false, status: 403, reason: '该文件类型不允许通过资源协议访问' }
  const allowed = allowedRoots.some((root) => {
    const resolved = path.resolve(root)
    return absPath === resolved || absPath.startsWith(resolved + path.sep)
  })
  if (!allowed) return { ok: false, status: 403, reason: '路径不在已挂载目录内' }
  return { ok: true, absPath, mime }
}

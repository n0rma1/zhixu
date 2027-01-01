// Resolves markdown image references to `docasset://` URLs served by the main
// process. Only whitelisted image extensions inside a mounted source root are
// reachable; everything else (or a broken reference) is passed through so the
// <img> onError placeholder shows up.

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp']

export function isLocalImageExt(url: string): boolean {
  const clean = url.split('#')[0].split('?')[0]
  const m = /\.([a-z0-9]+)$/i.exec(clean)
  return Boolean(m && IMAGE_EXTS.includes(m[1].toLowerCase()))
}

/** Returns the directory portion of an absolute file path (renderer has no node:path). */
export function dirnameOf(p: string): string {
  const norm = p.replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  if (idx <= 0) return idx === 0 ? '/' : norm
  return norm.slice(0, idx)
}

/**
 * Rewrites relative/absolute local image references into docasset URLs.
 * - `http(s)`, `data:`, `blob:`, `mailto:`, `docasset://` and anchors pass through untouched
 * - `./a.png`, `a.png`, `../a.png` resolve against the markdown file's directory
 * - `/abs/a.png` is treated as a filesystem absolute path
 */
export function resolveMarkdownAssetUrl(url: string, basePath?: string): string {
  const raw = (url || '').trim()
  if (!raw) return raw
  const lower = raw.toLowerCase()
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('data:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('docasset://') ||
    raw.startsWith('#')
  ) {
    return raw
  }
  if (!basePath) return raw
  if (!isLocalImageExt(raw)) return raw

  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    // Keep the raw form when it contains stray percent signs.
  }
  decoded = decoded.replace(/\\/g, '/')

  const dir = dirnameOf(basePath)
  let abs: string
  if (decoded.startsWith('/')) {
    abs = decoded
  } else if (decoded.startsWith('./') || decoded.startsWith('../')) {
    const parts = dir.split('/').filter(Boolean)
    const rest = decoded.replace(/^\.\//, '').split('/')
    for (const seg of rest) {
      if (seg === '..') parts.pop()
      else if (seg && seg !== '.') parts.push(seg)
    }
    abs = '/' + parts.join('/')
  } else {
    // Bare filename like `img/a.png` (no ./ prefix) resolves like ./ too.
    const parts = dir.split('/').filter(Boolean)
    for (const seg of decoded.split('/')) {
      if (seg === '..') parts.pop()
      else if (seg && seg !== '.') parts.push(seg)
    }
    abs = '/' + parts.join('/')
  }
  return `docasset://asset/${encodeURIComponent(abs.replace(/\/{2,}/g, '/'))}`
}

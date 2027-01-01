import type { ArchiveRow } from './archive'

/**
 * 混合目录「整理与提炼」桌面的纯归类逻辑（供渲染层与单元测试共用）。
 * 状态视图收敛为四类动作导向视图：待确认归属 / 建议归属 / 已归属 / 更多状态。
 */

/** 首层子目录聚合键：'' 表示根目录散落文件，'docs' 表示 docs/ 前缀下的文件。 */
export function dirKey(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const idx = normalized.indexOf('/')
  return idx > 0 ? normalized.slice(0, idx) : ''
}

export interface DirGroup {
  /** 首层目录名；'' 表示根目录。 */
  dir: string
  rows: ArchiveRow[]
  keyCount: number
}

/**
 * 待确认归属的文件按首层子目录聚合，根目录文件单独成组；
 * 根目录组排最前，其余按目录名排序，保证列表稳定可预期。
 */
export function groupPendingByDir(rows: ArchiveRow[]): DirGroup[] {
  const groups = new Map<string, ArchiveRow[]>()
  for (const row of rows) {
    const key = dirKey(row.path)
    const list = groups.get(key)
    if (list) list.push(row)
    else groups.set(key, [row])
  }
  return [...groups.entries()]
    .map(([dir, groupRows]) => ({
      dir,
      rows: groupRows,
      keyCount: groupRows.filter(r => r.role === 'key').length
    }))
    .sort((a, b) => a.dir === b.dir ? 0 : a.dir === '' ? -1 : b.dir === '' ? 1
      : a.dir.localeCompare(b.dir, 'zh-CN'))
}

/** 待确认归属：待确认/未确定空间（含内容已变需重新确认的 review 行）；异常行归入「异常」视图。 */
export function isPendingRow(r: ArchiveRow): boolean {
  if (r.external || r.issue) return false
  if (r.review) return true
  return !r.owner && r.kind === 'uncertain'
}

/** 建议归属：匹配已有空间 + 建议新建（尚未归属）。 */
export function isSuggestedRow(r: ArchiveRow): boolean {
  return !r.external && !r.review && !r.owner && (r.kind === 'match' || r.kind === 'new')
}

/** 已归属：归属已确认（不含引用与待复核）。 */
export function isFiledRow(r: ArchiveRow): boolean {
  return !!r.owner && !r.external && !r.review
}

/** 已舍弃：人工舍弃且未恢复的文件。 */
export function isDismissedRow(r: ArchiveRow): boolean {
  return !r.owner && !r.external && r.kind === 'dismissed'
}

/**
 * 可一键采纳的高置信建议：匹配已有空间 + 高可信 + 尚未归属，
 * 与后台自动归入（autoMatch）的口径一致（排除个人空间与低价值文件）。
 */
export function isHighConfidenceAdoptable(r: ArchiveRow): boolean {
  return !r.external && !r.issue && !!r.revision && !r.review && !r.owner && r.role !== 'noise' &&
    r.kind === 'match' && r.confidence === 'high' && !!r.target && r.target !== 'personal'
}

export interface DeskCounts {
  /** 高置信建议份数（建议归属中可信度为高的部分）。 */
  highConfidence: number
  /** 待确认归属份数。 */
  pending: number
  /** 待确认归属分布的首层子目录数。 */
  pendingDirs: number
  /** 已归属份数。 */
  filed: number
}

/** 顶部引导条的汇总数字：高置信建议 X · 待确认归属 Y（Z 个子目录）· 已归属 W。 */
export function deskCounts(rows: ArchiveRow[]): DeskCounts {
  const pending = rows.filter(isPendingRow)
  return {
    highConfidence: rows.filter(r => isSuggestedRow(r) && r.confidence === 'high').length,
    pending: pending.length,
    pendingDirs: new Set(pending.map(r => dirKey(r.path))).size,
    filed: rows.filter(isFiledRow).length
  }
}

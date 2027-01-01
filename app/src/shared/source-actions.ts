import type { DataSource, KnowledgeTier, WatchMode } from './types/domain'

/**
 * 目录卡片操作区收口的动态文案（纯函数，供渲染层展示与单元测试共用）。
 * 「解绑 → 混合目录」操作按层级显示不同的按钮与确认弹窗标题。
 */
const UNBIND_SPACE_LABELS: Record<KnowledgeTier, string> = {
  project: '项目',
  product: '产品',
  personal: '个人空间'
}

export function unbindToMixedLabel(tier: KnowledgeTier): string {
  return `解绑${UNBIND_SPACE_LABELS[tier]}，更新为混合目录`
}

export function unbindConfirmTitle(tier: KnowledgeTier): string {
  return `确认解绑${UNBIND_SPACE_LABELS[tier]}并更新为混合目录？`
}

/** 副信息区的自动同步状态：实时监听 / 定时兜底 / 手动触发。 */
export function autoSyncLabel(watchMode: WatchMode): string {
  if (watchMode === 'realtime') return '自动同步中'
  if (watchMode === 'scheduled') return '定时同步'
  return '手动触发'
}

/** 上次扫描时间的相对展示；lastSyncAt 缺失时提示尚未扫描。 */
export function formatLastSync(lastSyncAt: string | null, now: number = Date.now()): string {
  if (!lastSyncAt) return '上次扫描：尚未扫描'
  const ts = new Date(lastSyncAt).getTime()
  if (!Number.isFinite(ts)) return '上次扫描：尚未扫描'
  const diffMin = Math.max(0, Math.floor((now - ts) / 60000))
  if (diffMin < 1) return '上次扫描：刚刚'
  if (diffMin < 60) return `上次扫描：${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `上次扫描：${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 30) return `上次扫描：${diffDay} 天前`
  return `上次扫描：${new Date(ts).toLocaleDateString('zh-CN')}`
}

/** 目录卡片的主按钮与提示文案随 mixed 状态收敛（普通目录 / 混合目录对称）。 */
export function sourcePrimaryAction(s: Pick<DataSource, 'mixed'>): { label: string } {
  return s.mixed ? { label: '智能归档工作台' } : { label: '整理与提炼' }
}

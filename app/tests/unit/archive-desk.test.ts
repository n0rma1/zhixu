import { describe, expect, it } from 'vitest'
import type { ArchiveRow } from '../../src/shared/archive'
import {
  deskCounts,
  dirKey,
  groupPendingByDir,
  isDismissedRow,
  isFiledRow,
  isHighConfidenceAdoptable,
  isPendingRow,
  isSuggestedRow
} from '../../src/shared/archive-desk'

const row = (overrides: Partial<ArchiveRow> & Pick<ArchiveRow, 'path'>): ArchiveRow => ({
  id: 'f-' + overrides.path,
  kind: 'uncertain',
  confidence: 'low',
  reasons: [],
  hash: 'h-' + overrides.path,
  role: 'reference',
  references: [],
  locked: false,
  curated: false,
  revision: 'rev-1',
  ...overrides
})

describe('整理与提炼 · 目录分组纯逻辑', () => {
  it('提取首层子目录聚合键，根目录散落文件返回空串', () => {
    expect(dirKey('docs/prd/需求.md')).toBe('docs')
    expect(dirKey('docs/设计.pptx')).toBe('docs')
    expect(dirKey('说明.md')).toBe('')
    expect(dirKey('/绝对路径/文件.md')).toBe('')
    expect(dirKey('poc\\clientA\\纪要.docx')).toBe('poc')
  })

  it('待确认文件按首层子目录聚合，根目录组排最前且统计关键文档数', () => {
    const rows = [
      row({ path: 'docs/prd-需求.md', role: 'key' }),
      row({ path: 'docs/方案说明.docx' }),
      row({ path: '说明.md', role: 'key' }),
      row({ path: 'poc/clientA/纪要.md' }),
      row({ path: 'poc/clientA/清单.xlsx' })
    ]
    const groups = groupPendingByDir(rows)
    expect(groups.map(g => g.dir)).toEqual(['', 'docs', 'poc'])
    expect(groups[0].rows.length).toBe(1)
    expect(groups[1].rows.length).toBe(2)
    expect(groups[1].keyCount).toBe(1)
    expect(groups[2].rows.length).toBe(2)
    expect(groups[2].keyCount).toBe(0)
  })
})

describe('整理与提炼 · 状态视图判定', () => {
  it('待确认归属 = 未确定空间 + 内容已变需复核，排除已归属/引用/异常', () => {
    expect(isPendingRow(row({ path: 'a.md' }))).toBe(true)
    expect(isPendingRow(row({ path: 'a.md', review: true, owner: 'project:1' }))).toBe(true)
    expect(isPendingRow(row({ path: 'a.md', owner: 'project:1' }))).toBe(false)
    expect(isPendingRow(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1' }))).toBe(false)
    expect(isPendingRow(row({ path: 'a.md', external: true }))).toBe(false)
    expect(isPendingRow(row({ path: 'a.md', issue: '解析失败' }))).toBe(false)
    expect(isPendingRow(row({ path: 'a.md', kind: 'dismissed' }))).toBe(false)
  })

  it('建议归属 = 匹配已有 + 建议新建且尚未归属', () => {
    expect(isSuggestedRow(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1' }))).toBe(true)
    expect(isSuggestedRow(row({ path: 'a.md', kind: 'new', confidence: 'medium' }))).toBe(true)
    expect(isSuggestedRow(row({ path: 'a.md', kind: 'new', confidence: 'medium', owner: 'project:1' }))).toBe(false)
    expect(isSuggestedRow(row({ path: 'a.md' }))).toBe(false)
  })

  it('已归属 / 已舍弃互斥且各自成立', () => {
    const filed = row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', owner: 'project:1' })
    expect(isFiledRow(filed)).toBe(true)
    expect(isFiledRow(row({ path: 'a.md' }))).toBe(false)
    expect(isFiledRow(row({ path: 'a.md', review: true, owner: 'project:1' }))).toBe(false)
    const dismissed = row({ path: 'a.md', kind: 'dismissed' })
    expect(isDismissedRow(dismissed)).toBe(true)
    expect(isDismissedRow(row({ path: 'a.md' }))).toBe(false)
    expect(isDismissedRow(row({ path: 'a.md', kind: 'dismissed', owner: 'project:1' }))).toBe(false)
  })
})

describe('整理与提炼 · 一键采纳与汇总数字', () => {
  it('高置信可采纳 = 匹配已有 + 高可信 + 未归属 + 可选状态', () => {
    const good = row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', role: 'key' })
    expect(isHighConfidenceAdoptable(good)).toBe(true)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'medium', target: 'project:1' }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'personal' }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', role: 'noise' }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', owner: 'project:1' }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', revision: '' }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', issue: '解析失败' }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'match', confidence: 'high', target: 'project:1', review: true }))).toBe(false)
    expect(isHighConfidenceAdoptable(row({ path: 'a.md', kind: 'new', confidence: 'high' }))).toBe(false)
  })

  it('deskCounts 汇总高置信建议 / 待确认归属 / 分布子目录 / 已归属', () => {
    const counts = deskCounts([
      row({ path: 'docs/a.md', kind: 'match', confidence: 'high', target: 'project:1' }),
      row({ path: 'docs/b.md', kind: 'new', confidence: 'high' }),
      row({ path: 'docs/c.md', kind: 'match', confidence: 'low', target: 'project:2' }),
      row({ path: 'poc/x.md' }),
      row({ path: '待确认-根目录.md' }),
      row({ path: 'docs/filed.md', kind: 'match', confidence: 'high', target: 'project:1', owner: 'project:1' }),
      row({ path: 'external.md', external: true })
    ])
    expect(counts.highConfidence).toBe(2)
    expect(counts.pending).toBe(2)
    expect(counts.pendingDirs).toBe(2)
    expect(counts.filed).toBe(1)
  })
})

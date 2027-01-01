import { expect, it } from 'vitest'
import { conflictEvidence } from '../../src/worker/ingestion/conflict-detection'

it('does not confuse unrelated changes in two documents from the same client', () => {
  expect(conflictEvidence(
    '客户甲调研记录。补货按目标水位执行，部分平台不支持库存同步。',
    '客户甲验收纪要。货主仅作为属性传递。SKU 接入取消品牌限制。'
  )).toBeNull()
})

it('identifies the two statements when the same threshold or permission changes', () => {
  const message = conflictEvidence('审批阈值为50,000元。', '审批阈值改为20000元。')
  expect(message).toContain('50,000元')
  expect(message).toContain('20000元')
  expect(conflictEvidence('允许批量导出', '禁止批量导出')).toContain('相反')
  expect(conflictEvidence('审批阈值为50,000元。', '审批阈值为50000元。')).toBeNull()
})

it('keeps formatting differences separate from rule changes and literal identifiers', () => {
  expect(conflictEvidence('审批阈值为50,000元。', '审批阈值为 50000 元')).toBeNull()
  expect(conflictEvidence('审批单A101必须复核', '审批单A102必须复核')).toBeNull()
  expect(conflictEvidence('允许订单导出', '无需订单导出')).toBeNull()
})

import { expect, it } from 'vitest'
import { categoryKeywords, localPath, suggestedPath } from '../../src/shared/knowledge-taxonomy'

it('groups aliases without collapsing distinct operations or similar words', () => {
  const known = ['业务知识/补货调拨/补货计算']
  expect(suggestedPath('分货与调拨/人工调整', known)).toBe('业务知识/补货调拨/调拨调整')
  expect(suggestedPath('补货计划/人工调整', known)).toBe('业务知识/补货调拨/补货调整')
  expect(suggestedPath('业务知识/库存管理/库存策略')).toBe('业务知识/库存管理/库存策略')
  expect(categoryKeywords('业务知识/需求预测/算法与特征')).toContain('需求计划')
  expect(localPath('需求调研', '', '', [])).toBe('项目实施/调研与方案')
  expect(localPath('天气预测', '', '', [])).toBe('未分类')
})

it('reuses unfamiliar domains locally, and does not guess between ambiguous parents', () => {
  const known = ['医疗服务/门诊预约/号源分配']
  expect(localPath('门诊预约取消', '', '', known)).toBe('医疗服务/门诊预约')
  expect(suggestedPath('就医/预约挂号/退号', known, ['门诊预约'])).toBe('医疗服务/门诊预约/退号')
  expect(suggestedPath('就医/预约挂号/退号', [...known, '运营/门诊预约/推广'], ['门诊预约'])).toBe('就医/预约挂号/退号')
})

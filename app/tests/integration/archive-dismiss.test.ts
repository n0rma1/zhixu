import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ArchiveReport, ArchiveRow } from '../../src/shared/archive'
import { isDismissedRow, isFiledRow, isHighConfidenceAdoptable, isPendingRow } from '../../src/shared/archive-desk'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'
import type { DataSource } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
let root: string
let sourceId: string
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-dismiss-'))
  service = new ZhixuCoreService(root, () => {}, async s => s, async s => s, 'test', true)
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'mixed', rootPath: root, name: '混合目录', watchMode: 'manual', autoMatch: false, useAi: false
  }) as { source: DataSource }
  sourceId = source.id
})
afterEach(() => {
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})
const write = (file: string, body = '') => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), '# 说明\n' + body +
    '审批业务规则适用于测试环境，请保留所有变更记录并核实操作人与时间。')
}
const run = (action: string, p = {}) =>
  service.handleRpc(IPC.SOURCE_ARCHIVE, { sourceId, action, ...p }) as Promise<ArchiveReport>
const byPath = (rows: ArchiveRow[], p: string) => {
  const row = rows.find(r => r.path === p)
  expect(row, `缺少文件 ${p}`).toBeTruthy()
  return row as ArchiveRow
}

it('整目录舍弃后重复扫描不复现为待确认，恢复后重新进入待确认', async () => {
  write('docs/需求.md')
  write('根目录说明.md', '本系统覆盖权限、工单与报表三大模块，需求范围包含多租户隔离、审批流配置与数据看板。' +
    '非功能需求明确响应时间与并发上限，接口联调与验收标准逐项登记，供评审与开发基线使用，后续变更需记录原因与责任人。')
  const first = await run('scan')
  const docsRow = byPath(first.rows, 'docs/需求.md')
  expect(isPendingRow(docsRow)).toBe(true)

  const dismissed = await run('dismiss', { ids: [docsRow.id] })
  expect(byPath(dismissed.rows, 'docs/需求.md')).toMatchObject({ kind: 'dismissed' })
  expect(dismissed.message).toContain('舍弃')

  // 开启 AI 后整目录重新扫描：已舍弃的文件不进入建议引擎，且不会复现为待确认；
  // 其余文件仍正常参与分析（模型被调用，说明扫描完整执行）。
  await run('settings', { settings: { autoMatch: false, autoCreate: false, autoExtract: false, useAi: true, pptOcr: false } })
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({ providerName: 'mock', text: '[]' })
  const second = await run('scan')
  expect(isDismissedRow(byPath(second.rows, 'docs/需求.md'))).toBe(true)
  expect(isPendingRow(byPath(second.rows, 'docs/需求.md'))).toBe(false)
  expect(isPendingRow(byPath(second.rows, '根目录说明.md'))).toBe(true)
  expect(model).toHaveBeenCalled()

  // 恢复 → 回到待确认；再次扫描保持待确认，不会被目录规则再次自动舍弃。
  const restored = await run('dismiss', { ids: [byPath(second.rows, 'docs/需求.md').id], restore: true })
  expect(isPendingRow(byPath(restored.rows, 'docs/需求.md'))).toBe(true)
  const third = await run('scan', { localOnly: true })
  expect(isPendingRow(byPath(third.rows, 'docs/需求.md'))).toBe(true)
})

it('舍弃子目录后，落入该目录的新文件在扫描时自动沿用舍弃规则', async () => {
  write('docs/prd.md')
  write('poc/其他.md')
  const first = await run('scan')
  await run('dismiss', { ids: [byPath(first.rows, 'docs/prd.md').id] })

  write('docs/新增方案.md')
  const second = await run('scan', { localOnly: true })
  const inherited = byPath(second.rows, 'docs/新增方案.md')
  expect(isDismissedRow(inherited)).toBe(true)
  expect(inherited.reasons.join()).toContain('docs')
  expect(isPendingRow(byPath(second.rows, 'poc/其他.md'))).toBe(true)
})

it('已舍弃的资料不能直接指定归属，须先恢复', async () => {
  write('需求.md')
  const { rows } = await run('scan')
  await run('dismiss', { ids: [rows[0].id] })
  const { rows: current } = await run('list')
  expect(isDismissedRow(current[0])).toBe(true)
  await expect(service.handleRpc(IPC.SOURCE_ARCHIVE, { sourceId, action: 'apply',
    rows: [{ id: current[0].id, revision: current[0].revision, target: 'personal' }], extract: false }))
    .rejects.toThrow('舍弃')
})

it('一键采纳：高置信匹配按建议空间确认归属且不触发提炼', async () => {
  const { projects, kb } = service.repos
  const productId = projects.createProduct({ name: '云川计划' }).id
  const owner = projects.createProject({ name: '龙和集团 · 交付实施', line: '交付实施', productId,
    profile: { client: '龙和集团', scope: '测试范围', status: '进行中', risks: '待核实' } })
  write('龙和集团/交付实施/启动方案.md', '客户：龙和集团\n使用云川计划。本项目明确业务范围与接口定义，参与角色和校验机制逐项登记，里程碑与验收标准供评审使用。')
  const report = await run('scan')
  const adoptable = report.rows.filter(isHighConfidenceAdoptable)
  expect(adoptable).toHaveLength(1)
  expect(adoptable[0]).toMatchObject({ kind: 'match', confidence: 'high', target: 'project:' + owner.id })

  const adopted = await service.handleRpc(IPC.SOURCE_ARCHIVE, { sourceId, action: 'apply',
    rows: adoptable.map(r => ({ id: r.id, revision: r.revision, target: r.target })), extract: false }) as ArchiveReport
  const filed = byPath(adopted.rows, '龙和集团/交付实施/启动方案.md')
  expect(filed.owner).toBe('project:' + owner.id)
  expect(isFiledRow(filed)).toBe(true)
  expect(filed.curated).toBe(false)
  expect(kb.listCards()).toHaveLength(0)
  expect(adopted.message).toContain('归档')
})

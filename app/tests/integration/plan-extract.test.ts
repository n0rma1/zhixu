import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipc/channels'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { previewPlanExtraction } from '../../src/worker/ingestion/plan-extract'
import { syncDataSource } from '../../src/worker/ingestion/scanner'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-plan-extract-'))
  service = new ZhixuCoreService(root, () => { }, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

it('classifies plan-named xlsx as key, extracts normalized tasks and imports them', async () => {
  const relPath = '云策产品（工业行业）迭代计划_20260909.xlsx'
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('迭代计划')
  ws.addRow(['任务名称', '开始日期', '结束日期', '负责人', '优先级', '状态', '进度', '备注'])
  ws.addRow(['需求评审会', '2026/9/9', '2026/9/12', '张工', 'P1', '进行中', 0.4, '输出评审结论'])
  ws.addRow(['上线发布', new Date(2026, 8, 15), null, '李产品', '紧急', '已完成', 1, ''])
  ws.addRow([null, null, null, null, null, null, null, null])
  await wb.xlsx.writeFile(path.join(root, relPath))

  const src = service.repos.kb.createSource({ rootPath: root, tier: 'personal', name: '产品资料' })
  const report = await syncDataSource(service.repos, null, src)
  expect(report.parsedFiles).toBe(1)
  const file = service.repos.kb.getCatalogedFileById(
    service.repos.kb.getRawFilesBySource(src.id)[0].id
  )!
  // The +5 plan-keyword bonus must push plan-named spreadsheets over the key threshold.
  expect(file.docRole).toBe('key')
  expect(file.importanceScore).toBeGreaterThanOrEqual(75)
  expect(file.docCategory).toBe('项目计划')

  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    text: JSON.stringify([
      {
        name: '需求评审会', startDate: '2026/9/9', endDate: '2026/9/12', role: '张工',
        priority: 'P1', status: '进行中', pct: 40, isMilestone: false, note: '输出评审结论'
      },
      {
        name: '上线发布', startDate: '9/15', endDate: null, role: '李产品',
        priority: '紧急', status: '已完成', pct: 100, isMilestone: true, note: ''
      },
      { name: '   ', startDate: null, endDate: null, role: '', priority: '', status: '', pct: 0, isMilestone: false, note: '' }
    ]),
    providerName: 'mock'
  })
  const preview = await previewPlanExtraction(service.repos, service.gateway, file.id)
  model.mockRestore()

  expect(preview.sheetName).toBe('迭代计划')
  expect(preview.suggestedProjectId).toBeNull()
  expect(preview.warnings.join('')).not.toContain('未能从文档中识别出任务行')
  expect(preview.tasks).toHaveLength(2)
  expect(preview.tasks[0]).toMatchObject({
    name: '需求评审会',
    startDate: '2026-09-09',
    endDate: '2026-09-12',
    priority: 'P1 高',
    status: '进行中',
    pct: 40,
    isMilestone: false
  })
  // Missing year falls back to the filename stamp (2026); missing end = start + 7.
  expect(preview.tasks[1]).toMatchObject({
    name: '上线发布',
    startDate: '2026-09-15',
    endDate: '2026-09-22',
    priority: 'P0 紧急',
    status: '已完成',
    pct: 100,
    isMilestone: true
  })

  const project = service.repos.projects.createProject({ name: '云策工业行业交付', line: '交付实施' })
  const imported = await service.handleRpc(IPC_CHANNELS.PLAN_IMPORT_TASKS, {
    projectId: project.id,
    tasks: preview.tasks,
    sourceRelPath: preview.file.relPath
  })
  expect(imported).toMatchObject({ created: 2, skipped: 0 })
  expect(service.repos.plan.listTasks({ projectId: project.id }).map(t => t.name).sort())
    .toEqual(['上线发布', '需求评审会'])

  // Invalid rows (bad dates, empty names) are skipped instead of failing the import.
  const mixed = await service.handleRpc(IPC_CHANNELS.PLAN_IMPORT_TASKS, {
    projectId: project.id,
    tasks: [
      { name: '坏行', startDate: 'not-a-date', endDate: '2026-09-12', priority: 'P2 中', status: '未开始', role: '', pct: 0, isMilestone: false, note: '' },
      { name: '', startDate: '2026-09-09', endDate: '2026-09-10', priority: 'P2 中', status: '未开始', role: '', pct: 0, isMilestone: false, note: '' }
    ],
    sourceRelPath: relPath
  })
  expect(mixed).toMatchObject({ created: 0, skipped: 2 })
})

it('extracts plan tasks from markdown plan text through file chunks', async () => {
  const relPath = '项目排期计划_20260301.md'
  fs.writeFileSync(path.join(root, relPath), '# 三月迭代计划\n\n- 需求确认：3/2 开始，3/4 结束，负责人 王工\n')
  const src = service.repos.kb.createSource({ rootPath: root, tier: 'personal', name: '计划目录' })
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]

  vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    text: JSON.stringify([
      { name: '需求确认', startDate: '3/2', endDate: '3/4', role: '王工', priority: '', status: '', pct: 0, isMilestone: false, note: '' }
    ]),
    providerName: 'mock'
  })
  const preview = await previewPlanExtraction(service.repos, service.gateway, file.id)
  expect(preview.sheetName).toBe('文档正文')
  expect(preview.tasks).toHaveLength(1)
  expect(preview.tasks[0]).toMatchObject({
    name: '需求确认',
    startDate: '2026-03-02',
    endDate: '2026-03-04',
    role: '王工',
    priority: 'P2 中',
    status: '未开始'
  })
})

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS, IPC_EVENTS } from '../../src/shared/ipc/channels'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { runMigrations } from '../../src/worker/db/connection'
import { classifyDocBatch } from '../../src/worker/ingestion/doc-classify'
import { syncDataSource } from '../../src/worker/ingestion/scanner'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-classify-'))
  service = new ZhixuCoreService(root, () => { }, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

function write(name: string, content: string) {
  const target = path.join(root, name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
}
const mount = () => service.repos.kb.createSource({ rootPath: root, tier: 'personal', name: '测试目录' })

it('re-runs migration 012 idempotently and restores doc_category columns', () => {
  const db = service.dbCtx.db
  db.exec('DELETE FROM schema_migrations WHERE version=12')
  db.exec('ALTER TABLE raw_files DROP COLUMN doc_category')
  db.exec('ALTER TABLE raw_files DROP COLUMN doc_category_method')
  db.exec('ALTER TABLE raw_files DROP COLUMN doc_category_confirmed')
  runMigrations(db)
  runMigrations(db)
  const cols = (db.prepare('PRAGMA table_info(raw_files)').all() as Array<{ name: string }>).map(c => c.name)
  expect(cols).toContain('doc_category')
  expect(cols).toContain('doc_category_method')
  expect(cols).toContain('doc_category_confirmed')
})

it('stores AI classification during scan and falls back to rules when the model fails', async () => {
  write('项目/需求规格说明书.md',
    '本系统为冷雾蓝灰后台管理平台，覆盖权限、工单与报表三大模块。需求范围包含多租户隔离、审批流配置与数据看板，非功能需求明确响应时间与并发上限，供评审与开发基线使用。')
  write('项目/操作手册.md',
    '第一章 安装与登录：下载客户端并配置服务器地址。第二章 权限配置：管理员分配角色与数据范围。第三章 日常运维：日志巡检、备份恢复与版本升级步骤，附常见故障排查表。')
  const src = mount()
  // Classify by inspecting the untrusted payload rather than batch order.
  const model = vi.spyOn(service.gateway, 'completeText').mockImplementation(async (req) => {
    const payload = req.messages[1].content
    const inputs = JSON.parse(
      payload.slice(payload.indexOf('['), payload.lastIndexOf(']') + 1)
    ) as Array<{ index: number; relPath: string }>
    const items = inputs.map((input) => ({
      index: input.index,
      category: input.relPath.includes('操作手册') ? '手册与培训' : '蓝图方案',
      reason: '按正文与文件名判断'
    }))
    return { text: JSON.stringify({ items }), providerName: 'mock' }
  })
  const report = await syncDataSource(service.repos, service.gateway, src, { useLlm: true })
  expect(report.aiClassifiedFiles).toBe(2)
  expect(report.aiClassifyError).toBeUndefined()
  const byName = new Map(
    service.repos.kb.listCatalogedFiles(src.id).map(f => [f.relPath.split('/').pop(), f])
  )
  const spec = byName.get('需求规格说明书.md')!
  const manual = byName.get('操作手册.md')!
  expect(spec.docCategory).toBe('蓝图方案')
  expect(spec.docCategoryMethod).toBe('ai')
  expect(manual.docCategory).toBe('手册与培训')
  expect(manual.docCategoryMethod).toBe('ai')

  // A rejected model call must never fail the scan: rule fallback stays visible.
  model.mockRejectedValue(new Error('未配置任何模型提供方'))
  write('项目/会议纪要.md',
    '会议时间：2026-01-05 上午。参会人：产品组、交付组、架构组。会议结论：按原计划推进二期上线，遗留问题由张工跟进并在下周例会同步进展与风险。')
  const report2 = await syncDataSource(service.repos, service.gateway, src, { useLlm: true })
  expect(report2.aiClassifiedFiles).toBe(0)
  expect(report2.aiClassifyError).toBeTruthy()
  const meeting = service.repos.kb
    .listCatalogedFiles(src.id)
    .find(f => f.relPath.endsWith('会议纪要.md'))!
  // The on-the-fly rule fallback (name contains 纪要) still classifies it.
  expect(meeting.docCategory).toBe('会议纪要')
  expect(meeting.docCategoryMethod).toBeUndefined()
})

it('classifyDocBatch rejects invalid categories and fails fast without a provider', async () => {
  write('项目/验收报告.md', '验收范围、结论与遗留问题清单。')
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]
  vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    text: '{"items":[{"index":0,"category":"不是合法类别","reason":"越界输出"}]}',
    providerName: 'mock'
  })
  await expect(classifyDocBatch(service.repos, service.gateway, [file.id]))
    .rejects.toThrow('模型输出 JSON 字段不符')
  // No provider configured anywhere → fail fast before spending tokens.
  vi.spyOn(service.gateway, 'resolveProviderForTask').mockImplementation(() => {
    throw new Error('未配置任何模型提供方')
  })
  await expect(classifyDocBatch(service.repos, service.gateway, [file.id]))
    .rejects.toThrow('未配置任何模型提供方')
})

it('classifies with live stage events, provider name and a hard timeout', async () => {
  write('项目/系统架构蓝图.md', '总体架构蓝图：分层架构、技术选型与演进路线，供评审定稿使用。')
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]
  // Stage events carry the routed provider name; pin it so it matches the mock result.
  vi.spyOn(service.gateway, 'resolveProviderForTask').mockReturnValue({
    id: 'p-mock', name: 'Mock 引擎', type: 'ccr'
  } as never)
  const stages: Array<{ stage: string; batchIndex?: number; provider?: string; docCount: number; docNames: string[] }> = []
  vi.spyOn(service.gateway, 'completeText').mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
    return { text: '{"items":[{"index":0,"category":"蓝图方案","reason":"总体架构蓝图"}]}', providerName: 'Mock 引擎' }
  })
  const result = await classifyDocBatch(service.repos, service.gateway, [file.id], {
    batchIndex: 4,
    onStage: (stage, info, idx) => stages.push({ stage, batchIndex: idx, provider: info.providerName, docCount: info.docCount, docNames: info.docNames })
  })
  expect(result.providerName).toBe('Mock 引擎')
  expect(result.proposals).toHaveLength(1)
  expect(result.proposals[0]).toMatchObject({ id: file.id, newCategory: '蓝图方案' })
  expect(stages.map((s) => s.stage)).toEqual(['prepare', 'model', 'parse'])
  expect(stages.every((s) => s.batchIndex === 4 && s.provider === 'Mock 引擎')).toBe(true)
  expect(stages[0]).toMatchObject({ docCount: 1, docNames: [expect.stringContaining('系统架构蓝图')] })

  // A hung model call must abort after the batch timeout with a readable error.
  vi.spyOn(service.gateway, 'completeText').mockImplementation(
    () => new Promise(() => { /* never settles */ })
  )
  await expect(
    classifyDocBatch(service.repos, service.gateway, [file.id], { timeoutMs: 40 })
  ).rejects.toThrow('模型分类超时')
})

it('salvages valid rows when the model leaks one invalid item', async () => {
  write('项目/联调接口说明.md', '接口规范：报文定义、字段映射与鉴权流程说明。')
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]
  vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    text: JSON.stringify({
      items: [
        { index: 0, category: '接口与数据', reason: '报文与字段映射说明' },
        { index: 99, category: '越界输出', reason: '幻觉行' }
      ]
    }),
    providerName: 'mock'
  })
  const result = await classifyDocBatch(service.repos, service.gateway, [file.id])
  expect(result.proposals).toHaveLength(1)
  expect(result.proposals[0].newCategory).toBe('接口与数据')
})

it('emits batch stage events over IPC with the renderer batch index', async () => {
  // A dedicated service records its own event emissions (in-memory DBs are
  // per-instance, so the shared `service` cannot double as the emitter here).
  const events: Array<Record<string, unknown>> = []
  const emitter = new ZhixuCoreService(root, (name, payload) => {
    if (name === IPC_EVENTS.DOC_CLASSIFY_PROGRESS) events.push(payload as Record<string, unknown>)
  }, async s => s, async s => s, 'test', true)
  try {
    write('项目/测试用例集.md', '测试方案与用例：覆盖登录、工单与报表模块。')
    const src = emitter.repos.kb.createSource({ rootPath: root, tier: 'personal', name: '测试目录' })
    await syncDataSource(emitter.repos, null, src)
    const file = emitter.repos.kb.getRawFilesBySource(src.id)[0]
    vi.spyOn(emitter.gateway, 'completeText').mockResolvedValue({
      text: '{"items":[{"index":0,"category":"测试与验收","reason":"测试方案用例"}]}',
      providerName: 'mock'
    })
    const batch = await emitter.handleRpc(IPC_CHANNELS.KB_CLASSIFY_DOCS_BATCH, {
      ids: [file.id], batchIndex: 6
    }) as { proposals: unknown[]; providerName: string }
    expect(batch.proposals).toHaveLength(1)
    expect(batch.providerName).toBe('mock')
    expect(events.map((e) => e.stage)).toEqual(['prepare', 'model', 'parse'])
    expect(events.every((e) => e.batchIndex === 6)).toBe(true)
    expect(events[0]).toMatchObject({ docCount: 1, docNames: [expect.stringContaining('测试用例集')] })
  } finally {
    emitter.dispose()
  }
})

it('applies confirmed categories and never overwrites manual edits', async () => {
  write('项目/供应链计划产品分享【20251219】.md', '面向客户的产品能力分享与演示说明。')
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]
  const cataloged = service.repos.kb.getCatalogedFileById(file.id)!
  // Rule engine misreads 计划 in the name — the historical bug this replaces.
  expect(cataloged.docCategory).toBe('项目计划')

  expect(service.repos.kb.applyDocCategories([{ id: file.id, category: '手册与培训', method: 'manual' }])).toBe(1)
  // Scan-time AI writes must not touch manual/confirmed rows.
  service.repos.kb.setDocCategory(file.id, '项目计划', 'ai')
  const afterManual = service.repos.kb.getCatalogedFileById(file.id)!
  expect(afterManual.docCategory).toBe('手册与培训')
  expect(afterManual.docCategoryMethod).toBe('manual')
  // The explicit apply flow (user confirmed) can update any row.
  service.repos.kb.applyDocCategories([{ id: file.id, category: '会议纪要', method: 'ai' }])
  expect(service.repos.kb.getCatalogedFileById(file.id)!.docCategory).toBe('会议纪要')
})

it('exposes batch classify and apply over IPC with category validation', async () => {
  write('项目/冷雾蓝灰后台设计系统规范.md', '设计系统规范：色板、间距、组件与暗色主题令牌。')
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]
  vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    text: '{"items":[{"index":0,"category":"详细设计","reason":"设计系统规范文档"}]}',
    providerName: 'mock'
  })
  const batch = await service.handleRpc(IPC_CHANNELS.KB_CLASSIFY_DOCS_BATCH, { ids: [file.id] }) as {
    proposals: Array<{ id: string; newCategory: string; oldCategory: string; reason: string }>
  }
  expect(batch.proposals).toHaveLength(1)
  expect(batch.proposals[0]).toMatchObject({
    id: file.id,
    newCategory: '详细设计'
  })
  expect(batch.proposals[0].oldCategory).not.toBe('详细设计')

  const apply = await service.handleRpc(IPC_CHANNELS.KB_CLASSIFY_DOCS_APPLY, {
    items: [
      { id: file.id, category: '详细设计', method: 'ai' },
      { id: file.id, category: '垃圾类别', method: 'ai' }
    ]
  }) as { updated: number }
  expect(apply.updated).toBe(1)
  const after = service.repos.kb.getCatalogedFileById(file.id)!
  expect(after.docCategory).toBe('详细设计')
  expect(after.docCategoryMethod).toBe('ai')

  await expect(service.handleRpc(IPC_CHANNELS.KB_CLASSIFY_DOCS_APPLY, {
    items: [{ id: file.id, category: '垃圾类别', method: 'ai' }]
  })).rejects.toThrow('没有需要应用的分类结果')
})

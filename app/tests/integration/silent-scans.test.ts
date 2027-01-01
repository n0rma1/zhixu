import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS as IPC, IPC_EVENTS, type SourceJobProgress } from '../../src/shared/ipc/channels'
import type { DataSource } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
let root: string
let events: { eventName: string; payload: unknown }[]

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-silent-'))
  events = []
  service = new ZhixuCoreService(root, (eventName, payload) => { events.push({ eventName, payload }) },
    async s => s, async s => s, 'test', true)
})

afterEach(() => {
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

const write = (relPath: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(root, relPath)), { recursive: true })
  fs.writeFileSync(path.join(root, relPath), content)
}

const jobEvents = (type?: string) => (events.filter(e => e.eventName === IPC_EVENTS.JOB_PROGRESS)
  .map(e => e.payload as SourceJobProgress)).filter(j => !type || j.jobType === type)

async function waitFor(pred: () => boolean, ms = 8000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (pred()) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  expect(pred(), '等待扫描完成超时').toBe(true)
}

it('本地 0-Token 编目（挂载首扫 / 手动刷新 / 定时兜底）全部静默，不产生模型调用', async () => {
  const model = vi.spyOn(service.gateway, 'completeText').mockRejectedValue(new Error('unexpected model call'))
  write('需求规格说明.md', '本系统覆盖权限、工单与报表三大模块，需求范围包含多租户隔离、审批流配置与数据看板，非功能需求明确响应时间与并发上限，供评审与开发基线使用。')
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'personal', rootPath: root, name: '本地目录', watchMode: 'manual'
  }) as { source: DataSource }

  // 挂载首扫：事件照发（供卡片状态行与弹窗使用），但必须全部携带 silent。
  const mountScans = jobEvents('folder_scan').filter(j => j.sourceId === source.id)
  expect(mountScans.length).toBeGreaterThan(0)
  expect(mountScans.every(j => j.silent === true)).toBe(true)

  // 手动「立即重新扫描」：同样静默。
  await service.handleRpc(IPC.SOURCE_SYNC_NOW, { id: source.id, extractMode: 'catalog_only' })
  expect(jobEvents('folder_scan').filter(j => j.sourceId === source.id).every(j => j.silent === true)).toBe(true)

  // 定时兜底 tick：同样静默，且全程 0 Token。
  const before = jobEvents('folder_scan').length
  service.autoScan.tick()
  await waitFor(() => jobEvents('folder_scan').slice(before)
    .some(j => j.status !== 'running' && j.status !== 'cancelling'))
  expect(jobEvents('folder_scan').every(j => j.silent === true)).toBe(true)
  expect(model).not.toHaveBeenCalled()
})

it('混合目录 localOnly 扫描静默（0 Token）；开启 AI 的手动扫描仍进队列并调用模型', async () => {
  write('海林医院/交付实施/项目启动计划.md',
    '客户：海林医院。项目名称：门诊预约升级。本文明确业务范围、接口定义、参与角色和校验机制，' +
    '并逐项登记里程碑计划、验收标准与责任人，供项目组评审与实施基线使用。')
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'mixed', rootPath: root, name: '混合工作区', watchMode: 'manual', useAi: false
  }) as { source: DataSource }
  const model = vi.spyOn(service.gateway, 'completeText').mockRejectedValue(new Error('unexpected model call'))

  await service.handleRpc(IPC.SOURCE_ARCHIVE, { sourceId: source.id, action: 'scan', localOnly: true })
  const localScans = jobEvents('archive_scan').filter(j => j.sourceId === source.id)
  expect(localScans.length).toBeGreaterThan(0)
  expect(localScans.every(j => j.silent === true)).toBe(true)
  expect(model).not.toHaveBeenCalled()

  // 桌面里的「重新扫描」（尊重 useAi:true 设置）：LLM 任务，必须照常进队列。
  await service.handleRpc(IPC.SOURCE_ARCHIVE, { sourceId: source.id, action: 'settings',
    settings: { autoMatch: false, autoCreate: false, autoExtract: false, useAi: true, pptOcr: false } })
  const mocked = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({ providerName: 'mock', text: '[]' })
  await service.handleRpc(IPC.SOURCE_ARCHIVE, { sourceId: source.id, action: 'scan' })
  const loudScans = jobEvents('archive_scan').filter(j => j.sourceId === source.id && !j.silent)
  expect(loudScans.length).toBeGreaterThan(0)
  expect(mocked).toHaveBeenCalled()
})

it('LLM 任务仍进队列：useLlm:true 扫描与 card_extract 不标记 silent', async () => {
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({ providerName: 'mock', text: '[]' })
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'personal', rootPath: root, name: '本地目录', watchMode: 'manual'
  }) as { source: DataSource }

  // 新增文件后才发起 useLlm:true 扫描：新文件需要 AI 分类（旧文件走不变快路径，不会调模型）。
  write('新增需求说明.md', '本系统覆盖权限、工单与报表三大模块，需求范围包含多租户隔离、审批流配置与数据看板，非功能需求明确响应时间与并发上限，供评审与开发基线使用。')
  const before = jobEvents('folder_scan').length
  await service.handleRpc(IPC.SOURCE_SYNC_NOW, { id: source.id, extractMode: 'catalog_only', useLlm: true })
  expect(model).toHaveBeenCalled()
  expect(jobEvents('folder_scan').slice(before).filter(j => j.sourceId === source.id).every(j => !j.silent)).toBe(true)

  const files = service.repos.kb.listCatalogedFiles(source.id)
  expect(files.length).toBeGreaterThan(0)
  await service.handleRpc(IPC.SOURCE_CURATE_FILES, { sourceId: source.id, rawFileIds: [files[0].id], useLlm: false })
  const extracts = jobEvents('card_extract')
  expect(extracts.length).toBeGreaterThan(0)
  expect(extracts.every(j => !j.silent)).toBe(true)
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DataSource } from '../../src/shared/types/domain'
import { IPC_CHANNELS as IPC, IPC_EVENTS } from '../../src/shared/ipc/channels'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
let root: string
let events: { eventName: string; payload: unknown }[]

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-bg-sync-'))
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

async function waitFor(pred: () => boolean, ms = 8000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (pred()) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  expect(pred(), '等待后台扫描完成超时').toBe(true)
}

const queueUpdated = () => events.filter(e => e.eventName === IPC_EVENTS.KB_QUEUE_UPDATED)

it('定时兜底扫描为新增文件完成编目、全程 0 Token 并推送变更事件', async () => {
  const model = vi.spyOn(service.gateway, 'completeText').mockRejectedValue(new Error('unexpected model call'))
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'personal', rootPath: root, name: '产品资料', watchMode: 'manual'
  }) as { source: DataSource }
  write('规格说明.md', '本系统覆盖权限、工单与报表三大模块，需求范围包含多租户隔离、审批流配置与数据看板。非功能需求明确响应时间与并发上限，接口联调与验收标准逐项登记，供评审与开发基线使用，后续变更需记录原因与责任人。')
  expect(service.repos.kb.listCatalogedFiles(source.id)).toHaveLength(0)
  expect(queueUpdated()).toHaveLength(0)

  // 手动触发一次定时兜底扫描（等价于 10 分钟定时 tick，无需真实等待）。
  service.autoScan.tick()
  await waitFor(() => service.repos.kb.listCatalogedFiles(source.id).length > 0)

  expect(model).not.toHaveBeenCalled()
  expect(service.repos.kb.listCatalogedFiles(source.id)[0].docRole).toBe('key')
  expect(queueUpdated().length).toBeGreaterThan(0)
})

it('混合目录后台兜底扫描强制 localOnly：即使设置开启 useAi 也不调用模型、不产出卡片', async () => {
  write('海林医院/交付实施/项目启动计划.md',
    '客户：海林医院。项目名称：门诊预约升级。本文明确业务范围、接口定义、参与角色和校验机制。')
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'mixed', rootPath: root, name: '混合工作区', useAi: true,
    autoMatch: true, autoCreate: true, autoExtract: true, watchMode: 'manual'
  }) as { source: DataSource }
  expect(source.mixed).toBe(true)
  const model = vi.spyOn(service.gateway, 'completeText').mockRejectedValue(new Error('unexpected model call'))
  expect(service.repos.kb.listCatalogedFiles(source.id)).toHaveLength(0)

  service.autoScan.tick()
  await waitFor(() => service.repos.kb.listCatalogedFiles(source.id).length > 0)

  expect(model).not.toHaveBeenCalled()
  expect(service.repos.kb.listCards()).toHaveLength(0)
})

it('SOURCE_SYNC_NOW 默认 0 Token，只有显式 useLlm:true 才触发 AI 文档分类', async () => {
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({ providerName: 'mock', text: '[]' })
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier: 'personal', rootPath: root, name: '产品资料', watchMode: 'manual'
  }) as { source: DataSource }
  write('需求规格说明A.md', '本系统覆盖权限、工单与报表三大模块，需求范围包含多租户隔离、审批流配置与数据看板，非功能需求明确响应时间与并发上限，供评审与开发基线使用。')

  await service.handleRpc(IPC.SOURCE_SYNC_NOW, { id: source.id, extractMode: 'catalog_only' })
  expect(model).not.toHaveBeenCalled()

  write('项目计划B.md', '项目启动计划明确里程碑、接口联调与上线验收安排，责任人逐项登记。项目名称：门诊预约升级，客户：海林医院，交付范围覆盖实施蓝图、验收标准与培训材料，风险与待确认项每周跟踪更新。')
  const res = await service.handleRpc(IPC.SOURCE_SYNC_NOW, { id: source.id, extractMode: 'catalog_only', useLlm: true })
  expect(res).toBeTruthy()
  expect(model).toHaveBeenCalled()
})

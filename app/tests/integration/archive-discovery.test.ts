import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ArchiveReport } from '../../src/shared/archive'
import type { DataSource, Project } from '../../src/shared/types/domain'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-archive-discovery-'))
  service = new ZhixuCoreService(root, () => {}, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

function write(folder: string, title: string, subject: string) {
  const dir = path.join(root, folder)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, title + '.md'), '# ' + title + '\n' + subject +
    '\n本文明确业务范围、接口定义、参与角色和校验机制。每个模块均应记录输入输出和变更原因，保留问题清单并注明后续责任人。')
}

async function mount() {
  const { source } = await service.handleRpc(IPC.SOURCE_CREATE, {
    tier:'mixed', rootPath:root, name:'混合工作区', useAi:false, autoMatch:true, autoCreate:true, watchMode:'manual'
  }) as { source:DataSource }
  expect(source.mixed).toBe(true)
  const run = (action: string, params = {}) => service.handleRpc(
    IPC.SOURCE_ARCHIVE, { sourceId:source.id, action, ...params }) as Promise<ArchiveReport>
  return run
}

it('creates one well-supported space, reuses it on incremental scan and watches incomplete groups', async () => {
  const model = vi.spyOn(service.gateway, 'completeText')
  const { projects, kb } = service.repos
  const product = projects.createProduct({ name:'云川计划' })
  const presales = projects.createProject({ name:'东湖商贸 · 售前', line:'售前', profile:{ client:'东湖商贸' } })
  const dir = '海林医院/交付实施'
  const fields = '客户：海林医院\n项目名称：门诊预约升级'
  for (const title of ['项目启动计划', '需求规格', '接口联调']) write(dir, title, fields)
  write('云川计划', '标准产品手册', '产品名称：云川计划')
  write('东湖商贸/售前', '报价方案', '客户：东湖商贸')
  write('明朗医院/售前', '投标方案', '客户：明朗医院')
  const run = await mount()
  const { rows } = await run('scan')
  const delivery = projects.listProjects().find(p => p.line === '交付实施')
  expect(delivery?.profile.client).toBe('海林医院')
  expect(delivery?.name).toContain('门诊预约升级')
  expect(projects.listProjects()).toHaveLength(2)
  expect(rows.filter(r => r.owner === 'project:' + delivery!.id)).toHaveLength(3)
  expect(rows.find(r => r.path.includes('明朗医院'))).toMatchObject({ kind:'potential', owner:undefined })
  expect(rows.find(r => r.path.includes('东湖商贸'))?.owner).toBe('project:' + presales.id)
  expect(rows.find(r => r.path.includes('云川计划'))?.owner).toBe('product:' + product.id)
  write(dir, '上线验收', fields)
  const next = await run('scan')
  expect(next.rows.find(r => r.path.includes('上线验收'))).toMatchObject({ kind:'match', owner:'project:' + delivery!.id })
  expect(kb.listKeyDocuments({projectId:delivery!.id})).toHaveLength(4)
  expect(projects.listProjects()).toHaveLength(2)
  expect(kb.listCards()).toHaveLength(0)
  expect(model).not.toHaveBeenCalled()
})

it('requires confirmation for handoff and reuses the linked delivery project on subsequent handoff', async () => {
  const { projects } = service.repos
  const productId = projects.createProduct({name:'云川计划'}).id
  const sale = projects.createProject({ name:'东湖商贸 · 售前', line:'售前', productId, profile:{client:'东湖商贸'} })
  for (const title of ['项目启动计划','需求规格','验收清单']) write('东湖商贸/交付实施', title, '客户：东湖商贸')
  const run = await mount()
  const { rows } = await run('scan')
  expect(rows).toHaveLength(3)
  expect(rows.every(row => row.kind === 'new' && !row.owner && row.draft?.handoffId === sale.id)).toBe(true)
  expect(projects.listProjects()).toHaveLength(1)
  const report = await run('apply', { rows:rows.map(({id,revision,draft}) => ({id,revision,draft})), extract:false })
  const delivery = await service.handleRpc(IPC.PROJECT_HANDOFF_TO_DELIVERY, {projectId:sale.id}) as Project
  expect(delivery).toMatchObject({line:'交付实施',productId})
  expect(report.rows.every(row => row.owner === 'project:' + delivery.id)).toBe(true)
  expect(projects.listProjects()).toHaveLength(2)
})

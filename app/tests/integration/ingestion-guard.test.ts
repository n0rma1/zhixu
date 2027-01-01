import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { curateSelectedFiles, syncDataSource } from '../../src/worker/ingestion/scanner'
import { IPC_CHANNELS } from '../../src/shared/ipc/channels'
import { distinctSources } from '../../src/shared/personal-knowledge'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-guard-'))
  service = new ZhixuCoreService(root, () => {}, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

function productSpace() {
  const { kb, projects } = service.repos
  const productId = projects.createProduct({ name: '产品甲' }).id
  const src = kb.createSource({ tier: 'product', productId, rootPath: root, name: '产品资料' })
  const scan = () => syncDataSource(service.repos, null, src)
  const curate = (ids?: string[]) => curateSelectedFiles(service.repos, service.gateway, src,
    ids || kb.listCatalogedFiles(src.id).map(f => f.id))
  return { kb, projects, productId, src, scan, curate }
}
const write = (name: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(root,name)), { recursive: true })
  fs.writeFileSync(path.join(root,name),content)
}
const response = (...rules: string[]) => ({ providerName: 'mock', text: JSON.stringify(
  rules.map((content,i) => ({ title: '结论' + i, cardType: '业务规则', content }))) })

it('skips same-file copies before the model call and retains every path even after a source moves', async () => {
  const { kb, src, scan, curate } = productSpace()
  write('设计/规范.md', '必须检查可见控件的点击效果。')
  write('设计/子目录/规范.md', '必须检查可见控件的点击效果。')
  await scan()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue(response('必须检查可见控件的点击效果。'))
  expect(await curate()).toMatchObject({ createdCards: 1, duplicateCards: 1, detectedConflicts: 0 })
  expect(await curate()).toMatchObject({ createdCards: 0, duplicateCards: 2 })
  expect(model).toHaveBeenCalledTimes(1)
  const first = kb.listCards()[0]
  expect(service.getBootstrap().library.sources?.[first.id]).toHaveLength(2)
  expect(kb.listCatalogedFiles(src.id).map(f => f.cardCount)).toEqual([1,1])
  expect(kb.countSourceCards(src.id)).toBe(1)
  kb.markRawFileRemoved(first.rawFileId!)
  expect(kb.getCard(first.id)?.status).toBe('active')
  expect(kb.getCard(first.id)?.rawFileId).not.toBe(first.rawFileId)
})

it('compares different titles and edited versions of the same file without deleting pending conflicts', async () => {
  const { kb, scan, curate } = productSpace()
  write('原始.md', '原始规则')
  await scan()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValueOnce(response('审批阈值为50,000元。'))
  await curate()
  const first = kb.listCards()[0]
  kb.updateCard(first.id, { title: '完全不同的标题' })
  write('原始.md', '调整后的规则，正文已经发生变化')
  await scan()
  model.mockResolvedValueOnce(response('审批阈值为 50000 元', '审批阈值改为20000元。'))
  expect(await curate()).toMatchObject({ createdCards: 0, duplicateCards: 1, detectedConflicts: 1 })
  const cf = kb.listConflicts()[0]
  expect(cf.oldCardId).toBe(first.id)
  expect(cf.aiAdvice).toContain('20000')
  expect(cf.newCard?.status).toBe('pending_review')
  await curate()
  expect(kb.listConflicts().map(c => c.id)).toEqual([cf.id])
  kb.resolveConflict(cf.id, 'keep_old')
  expect(await curate()).toMatchObject({ createdCards: 0, detectedConflicts: 0 })
  expect(kb.listConflicts('open')).toHaveLength(0)
  expect(model).toHaveBeenCalledTimes(2)
  expect(kb.listCards()).toHaveLength(1)
})

it('blocks project subtrees on scan and on direct RPC, with navigation to separately mounted projects', async () => {
  const { kb, src, productId, projects, curate } = productSpace()
  const project = projects.createProject({ name: '交付乙', line: '交付实施', productId })
  const mounted = kb.createSource({ name: '交付乙', rootPath: path.join(root,'客户','乙'), tier: 'project', projectId: project.id })
  for (const name of ['客户/乙/需求.md','08 项目实施/未挂载/需求.md','实施项目/方案.md','客户/乙产品/标准.md']) {
    write(name, '业务规则与标准说明。')
  }
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue(response('允许发起订单审批。'))
  const report = await syncDataSource(service.repos, service.gateway, src, { useLlm: true, extractMode: 'all' })
  expect(report).toMatchObject({ skippedProjectFiles: 3, parsedFiles: 1, createdCards: 1 })
  const files = kb.listCatalogedFiles(src.id)
  const linked = files.find(f => f.projectReference?.projectId === project.id)!
  expect(kb.getFileChunks(linked.id)).toEqual([])
  expect(await curate([linked.id])).toMatchObject({ createdCards: 0, skippedProjectFiles: 1 })
  expect(model).toHaveBeenCalledTimes(1)
  const r = await syncDataSource(service.repos, service.gateway, mounted, { useLlm: true, extractMode: 'all' })
  expect(r.createdCards).toBe(1)
  expect(kb.listCards({ tier: 'project' })).toHaveLength(1)
  expect(kb.listCards({ tier: 'product' })).toHaveLength(1)
})

it('keeps preexisting implementation cards for reference but out of product search and extraction', async () => {
  const { kb, src, productId, curate } = productSpace()
  const relPath = '08 项目实施/客户/设计.md'
  const id = kb.upsertRawFile({ sourceId: src.id, relPath, absPath:path.join(root,relPath), ext:'md', fileSize:123,
    mtimeMs:1, sha256:'legacy', parseStatus:'parsed', docRole:'key' })
  const old = kb.createCard({ tier:'product', productId, rawFileId:id, title:'项目定制', content:'项目定制功能',
    originLabel:'设计.md', status:'active', cardType:'功能能力' })
  expect(kb.listKeyDocuments({ sourceId: src.id })).toHaveLength(0)
  expect(kb.listCardsForScope({ scope:'product', productId })).toHaveLength(0)
  expect(kb.searchCardsScoped({ scope:'product', productId, query:'项目定制' })).toHaveLength(0)
  const { cards } = service.getBootstrap()
  expect(cards[0].projectReference).toBeDefined()
  expect(distinctSources(cards, new Set(), cards)).toHaveLength(0)
  expect(await curate()).toMatchObject({ skippedProjectFiles: 1 })
  await expect(service.handleRpc(IPC_CHANNELS.KB_EXTRACT_PERSONAL, { cardIds: [old.id] })).rejects.toThrow(/仅支持/)
  await expect(service.handleRpc(IPC_CHANNELS.KB_PREVIEW_PROMOTE, { cardId: old.id })).rejects.toThrow(/请选择/)
  expect(kb.getCard(old.id)).toEqual(old)
})

it('checks personal confirmations in batch order and holds a contrary rule for review', async () => {
  const { kb, productId } = productSpace()
  const drafts = ['允许订单导出。','允许订单导出','禁止订单导出。'].map((content,i) => {
    const card = kb.createCard({ tier:'product',productId,status:'active',content,title:'规则'+i,originLabel:'原文',cardType:'业务规则' })
    return { title: card.title, sourceUpdatedAt: card.updatedAt, sourceCardId: card.id, content }
  })
  const report = await service.handleRpc(IPC_CHANNELS.KB_CONFIRM_PERSONAL, { drafts })
  expect(report).toEqual({ created: 1, conflicts: 1 })
  expect(kb.listCards({ tier:'personal' })).toHaveLength(1)
  expect(kb.listConflicts()[0].tier).toBe('personal')
})

it('links equivalent rules across distinct files and respects their conditions', async () => {
  const { kb, src, scan, curate } = productSpace()
  for (const f of ['标准','副本','区域']) write(f+'.md',f+'业务规则文件')
  await scan()
  const model = vi.spyOn(service.gateway, 'completeText')
  model.mockResolvedValueOnce(response('订货上限10箱。'))
    .mockResolvedValueOnce(response('订货上限 10 箱'))
    .mockResolvedValueOnce({providerName:'mock', text: JSON.stringify([
      {title:'限量', cardType:'业务规则', content:'订货上限为20箱。', applicableCondition:'华南'},
      {title:'新规', cardType:'业务规则', content:'订货上限为20箱。'}
    ])})
  expect(await curate()).toMatchObject({ createdCards: 2, duplicateCards: 1, detectedConflicts: 1 })
  expect(kb.countSourceCards(src.id)).toBe(3)
  const standard = kb.listCards().find(c => !c.applicableCondition)!
  expect(service.getBootstrap().library.sources?.[standard.id]).toHaveLength(2)
  expect(kb.listConflicts()[0].oldCardId).toBe(standard.id)
})

it('learns industry categories during extraction and reuses them without a separate organizing call', async () => {
  const { kb, scan, curate } = productSpace()
  write('挂号.md', '门诊预约开放时间')
  write('排班.md', '预约排班与号源')
  await scan()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValueOnce({ providerName:'mock', text:JSON.stringify([
    { title:'挂号时间', cardType:'业务规则', content:'提前七天开放挂号。', categoryPath:'医疗服务 > 门诊预约 > 放号时间' }
  ]) }).mockResolvedValueOnce({ providerName:'mock', text:JSON.stringify([
    { title:'号源调度', cardType:'业务规则', content:'医生请假后冻结未分配号源。', categoryPath:'业务知识/预约挂号/排班', domainAliases:['门诊预约'] },
    { title:'需求预测流程', cardType:'业务规则', content:'按周预测各科室需求。', categoryPath:'错误/超出/三级/路径' }
  ]) })
  expect(await curate()).toMatchObject({ createdCards:3 })
  expect(model).toHaveBeenCalledTimes(2)
  expect(model.mock.calls[1][0].messages[1].content).toContain('医疗服务/门诊预约/放号时间')
  const { byId } = service.getBootstrap().library
  const pathFor = (title: string) => byId[kb.listCards().find(c => c.title === title)!.id]
  expect(pathFor('号源调度')).toMatchObject({ path:'医疗服务/门诊预约/排班', method:'ai' })
  expect(pathFor('需求预测流程')).toMatchObject({ path:'业务知识/需求预测/预测流程', method:'local' })
})

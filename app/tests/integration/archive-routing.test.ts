import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import type { ArchiveReport, ArchiveRow } from '../../src/shared/archive'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'
import type { DataSource } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
let root: string
let sourceId: string
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(),'zhixu-routing-'))
  service = new ZhixuCoreService(root,()=>{},async s=>s,async s=>s,'test',true)
  const {source} = await service.handleRpc(IPC.SOURCE_CREATE,{tier:'mixed',rootPath:root,name:'工作',
    watchMode:'manual',autoMatch:false,useAi:false}) as {source:DataSource}
  sourceId = source.id
})
afterEach(() => {
  service.dispose()
  fs.rmSync(root,{recursive:true,force:true})
})
const write = (file='流程需求.md',body='指定责任部门在审批时核实库存和订单，并记录操作人及处理时间，若存在例外则转交业务负责人进行复核。') => {
  fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true})
  fs.writeFileSync(path.join(root,file),'# 需求说明\n审批业务规则适用于测试环境。'+body+'请保留所有变更记录。')
}
const run = (action:string,p={})=>service.handleRpc(IPC.SOURCE_ARCHIVE,{sourceId,action,...p}) as Promise<ArchiveReport>
const assign = (r:ArchiveRow,target:string,extras={})=>({id:r.id,revision:r.revision,target,...extras})
const apply = (rows:unknown[],extract=false)=>run('apply',{rows,extract})
const docs = (projectId?:string)=>service.repos.kb.listKeyDocuments({projectId})
const project = (name:string, productId?:string)=>service.repos.projects.createProject({name,line:'交付实施',productId})

it('keeps unassigned files isolated, checks references against product membership, and never promotes by source tier', async ()=>{
  const {projects,kb} = service.repos
  const productId=projects.createProduct({name:'产品甲'}).id
  const linked=project('乙',productId)
  const other=project('丙')
  write()
  const [file]=(await run('scan')).rows
  expect(docs()).toHaveLength(0)
  await expect(service.handleRpc(IPC.SOURCE_GET_FILE_CONTENT,{rawFileId:file.id})).rejects.toThrow('归属')
  await expect(service.handleRpc(IPC.SOURCE_CURATE_FILES,{sourceId,rawFileIds:[file.id]})).rejects.toThrow('归属')
  const [owned]=(await apply([assign(file,'product:'+productId)],true)).rows
  expect(kb.listCards({tier:'product'})).toHaveLength(1)
  expect(kb.listCards({tier:'personal'})).toHaveLength(0)
  await expect(apply([assign(owned,'project:'+other.id,{reference:true})])).rejects.toThrow('引用')
  expect(docs(linked.id)).toHaveLength(0)
  const report=await apply([assign(owned,'project:'+linked.id,{reference:true})],true)
  expect(docs(linked.id)[0]).toMatchObject({id:file.id,referenced:true})
  expect(docs(other.id)).toHaveLength(0)
  expect(kb.listCards()).toHaveLength(1)
  await run('undo',{id:report.history[0].id})
  expect(docs(linked.id)).toHaveLength(0)
  expect(kb.listCards()).toHaveLength(1)
})

it('protects manual choices, rolls back stale batches, reassigns and restores the original card and alias', async ()=>{
  write()
  const a=project('客户甲'), b=project('客户乙')
  const [file]=(await run('scan')).rows
  const [locked]=(await apply([assign(file,'project:'+a.id,{lock:true,alias:'甲公司'})],true)).rows
  const [original]=service.repos.kb.listCards()
  expect(original.projectId).toBe(a.id)
  await expect(apply([assign(file,'project:'+b.id)])).rejects.toThrow('变化')
  await expect(apply([assign(locked,'project:'+b.id)])).rejects.toThrow('锁定')
  const [unlocked]=(await apply([assign(locked,'project:'+a.id,{lock:false})])).rows
  const moved=await apply([assign(unlocked,'project:'+b.id,{alias:'乙公司'})],true)
  expect(service.repos.kb.listCards().map(c=>c.projectId)).toEqual([b.id])
  expect(docs(a.id)).toHaveLength(0)
  expect(docs(b.id)).toHaveLength(1)
  const restored=await run('undo',{id:moved.history[0].id})
  expect(restored.aliases).toEqual({'甲公司':'project:'+a.id})
  expect(service.repos.kb.listCards().map(c=>c.id)).toEqual([original.id])
  expect(docs(b.id)).toHaveLength(0)
})

it('respects a deeper mount, deduplicates copies on assignment, and flags changed ownership evidence',async ()=>{
  const {kb}=service.repos
  const sub = path.join(root,'独立目录')
  const owner = project('甲方')
  kb.createSource({tier:'project',projectId:owner.id,name:'子目录',rootPath:sub})
  write('独立目录/方案.md')
  write('a需求.md')
  write('b需求.md')
  const report=await run('scan')
  const external=report.rows.find(f=>f.external)!
  expect(kb.getFileChunks(external.id)).toEqual([])
  const eligible=report.rows.filter(r=>!r.external)
  const assignments=eligible.map(r=>assign(r,'project:'+owner.id))
  await expect(apply([...assignments,assign(external,'personal')])).rejects.toThrow()
  expect(docs()).toHaveLength(0)
  await apply(assignments,true)
  expect(kb.listCards()).toHaveLength(1)
  write('a需求.md','新客户文档，不能自动进入旧空间。'.repeat(10))
  const rawFileId = eligible.find(r=>r.path==='a需求.md')!.id
  await expect(service.handleRpc(IPC.SOURCE_GET_FILE_CONTENT,{rawFileId})).rejects.toThrow('原件已变化')
  const update=await run('scan')
  expect(update.rows.find(f=>f.path==='a需求.md')?.review).toBe(true)
  expect(docs(owner.id).map(f=>f.relPath)).toEqual(['b需求.md'])
  await expect(service.handleRpc(IPC.SOURCE_GET_FILE_CONTENT,{rawFileId})).rejects.toThrow('归属')
})

it('keeps failed AI extraction pending, then retries just that file with the chosen local mode',async ()=>{
  const owner = project('提炼测试')
  write('甲需求.md')
  write('乙需求.md','补货订单优先检查在途量和锁定量，缺货时执行重新分配，补足数量后再提交仓库复核。')
  const {settings,rows} = await run('scan')
  await run('settings',{settings:{...settings,useAi:true}})
  const model=vi.spyOn(service.gateway,'completeText')
    .mockResolvedValueOnce({providerName:'mock',text:'[]'})
    .mockRejectedValueOnce(new Error('测试模型断开'))
  const failed=await apply(rows.map(r=>assign(r,'project:'+owner.id)),true)
  expect(failed.paused).toBe(true)
  expect(failed.message).toContain('1 份待重试')
  expect(failed.rows.filter(r=>r.curated)).toHaveLength(1)
  expect(service.repos.kb.listCards()).toHaveLength(0)
  await run('settings',{settings})
  const done=await run('resume')
  expect(done.paused).toBe(false)
  expect(done.rows.every(r=>r.curated)).toBe(true)
  expect(service.repos.kb.listCards()).toHaveLength(1)
  expect(model).toHaveBeenCalledTimes(2)
})

it('rejects a stale proposal after an independent child mount and prevents duplicate mixed roots',async ()=>{
  write('客户/需求.md')
  const [file]=(await run('scan')).rows
  const owner=project('客户甲')
  const original = service.repos.kb.getSource(sourceId)
  const duplicate = await service.handleRpc(IPC.SOURCE_CREATE,{tier:'project',projectId:owner.id,rootPath:root,name:'同一目录',watchMode:'manual'}) as {source:DataSource;alreadyMounted:boolean}
  expect(duplicate).toMatchObject({alreadyMounted:true,source:{id:sourceId}})
  const mixedDuplicate = await service.handleRpc(IPC.SOURCE_CREATE,{tier:'mixed',rootPath:root,name:'重复',watchMode:'manual',useAi:true}) as {source:DataSource;alreadyMounted:boolean}
  expect(mixedDuplicate).toMatchObject({alreadyMounted:true,source:{id:sourceId}})
  expect(service.repos.kb.listSources()).toHaveLength(1)
  expect(service.repos.kb.getSource(sourceId)).toEqual(original)
  const child = service.repos.kb.createSource({tier:'project',projectId:owner.id,rootPath:path.join(root,'客户'),name:'独立项目'})
  const childDuplicate = await service.handleRpc(IPC.SOURCE_CREATE,{tier:'mixed',rootPath:path.join(root,'客户'),name:'重复子目录',watchMode:'manual'}) as {source:DataSource;alreadyMounted:boolean}
  expect(childDuplicate).toMatchObject({alreadyMounted:true,source:{id:child.id}})
  expect(service.repos.kb.getSource(child.id)).toEqual(child)
  
  await expect(apply([assign(file,'personal')],true)).rejects.toThrow('变化')
  expect(service.repos.kb.listCards()).toHaveLength(0)
  expect((await run('scan')).rows[0].external).toBe(true)
})

it('undoing a reference does not remove knowledge extracted later in the main product',async ()=>{
  const {projects,kb}=service.repos
  const productId=projects.createProduct({name:'产品甲'}).id
  const linked=project('客户甲',productId)
  write()
  const [file]=(await run('scan')).rows
  const [owned]=(await apply([assign(file,'product:'+productId)])).rows
  const ref=await apply([assign(owned,'project:'+linked.id,{reference:true})])
  await service.handleRpc(IPC.SOURCE_CURATE_FILES,{sourceId,rawFileIds:[file.id],useLlm:false})
  const [card]=kb.listCards()
  await run('undo',{id:ref.history[0].id})
  expect(docs(linked.id)).toHaveLength(0)
  expect(kb.listCards().map(c=>c.id)).toEqual([card.id])
})

it('opts a legacy product mount into mixed routing without re-extracting or adopting implementation files',async ()=>{
  const productId=service.repos.projects.createProduct({name:'原有产品'}).id
  write('原目录/产品需求.md')
  write('原目录/实施项目/交付需求.md')
  const {source}=await service.handleRpc(IPC.SOURCE_CREATE,{tier:'product',name:'原目录',productId,
    rootPath:path.join(root,'原目录'),watchMode:'manual',extractMode:'all'}) as {source:DataSource}
  const [card]=service.repos.kb.listCards()
  expect(card.productId).toBe(productId)
  const model=vi.spyOn(service.gateway,'completeText')
  const report=await run('enable',{sourceId:source.id})
  expect(report.settings).toMatchObject({useAi:false,autoMatch:false,autoExtract:false})
  expect(report.rows.find(r=>r.path==='产品需求.md')).toMatchObject({owner:'product:'+productId,curated:true})
  expect(report.rows.find(r=>r.path.includes('实施项目'))?.owner).toBeUndefined()
  expect(service.repos.kb.listCards().map(c=>c.id)).toEqual([card.id])
  expect(model).not.toHaveBeenCalled()
})

it('resumes a paused model job and reuses cached evidence on subsequent scans',async ()=>{
  write()
  const {settings}=await run('list')
  await run('settings',{settings:{...settings,useAi:true}})
  const model=vi.spyOn(service.gateway,'completeText').mockImplementation(async()=>{
    await run('pause')
    return {providerName:'mock',text:'{"rows":[{"index":1}]}'}
  })
  expect((await run('scan')).paused).toBe(true)
  expect((await run('resume')).paused).toBe(false)
  await run('scan')
  expect(model).toHaveBeenCalledTimes(1)
})

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import JSZip from 'jszip'
import pptxgen from 'pptxgenjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { runMigrations } from '../../src/worker/db/connection'
import { curateSelectedFiles, syncDataSource, previewDirectoryScan } from '../../src/worker/ingestion/scanner'
import { parseLocalFile } from '../../src/worker/ingestion/parsers'
import { buildDocumentRichPreview } from '../../src/worker/ingestion/parsers/preview'
import { verifySlideItems } from '../../src/worker/ingestion/slide-batches'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-presentation-'))
  service = new ZhixuCoreService(root, () => {}, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

function setup() {
  const { kb, projects } = service.repos
  const productId = projects.createProduct({ name: '产品甲' }).id
  const src = kb.createSource({ tier: 'product', productId, rootPath: root, name: '产品资料' })
  const files = () => kb.listCatalogedFiles(src.id)
  const scan = (pptOnly = false) => syncDataSource(service.repos, null, src, { pptOnly })
  const curate = () => curateSelectedFiles(service.repos, service.gateway, src, files().map(f => f.id))
  return { kb, src, files, scan, curate }
}

async function deck(name: string, finalText = '尾页关键审批规则') {
  const show = new pptxgen()
  for (let n = 1; n <= 8; n++) {
    const slide = show.addSlide()
    slide.addText(n === 8 ? finalText : '场景 ' + n + ' 的核心规则')
    if (n === 1) {
      slide.addNotes('仅供内部使用的备注')
      slide.addTable([['城市','件数'],['上海','200']].map(row => row.map(text => ({ text }))))
      slide.addChart(show.ChartType.bar, [{name:'销量',labels:['一月','二月'],values:[205, 185]}])
    }
  }
  const file = path.join(root, name)
  await show.writeFile({ fileName: file })
  return file
}

it('uses OPC order and real notes relationships, reads table/chart caches, excludes hidden slides from knowledge', async () => {
  const file = await deck('顺序.pptx')
  const zip = await JSZip.loadAsync(fs.readFileSync(file))
  const order = await zip.file('ppt/presentation.xml')!.async('string')
  const ids = order.match(/<p:sldId [^>]+\/>/g)!
  zip.file('ppt/presentation.xml', order.replace(ids[0], ids[1]).replace(ids[1] + ids[1], ids[1] + ids[0]))
  zip.file('ppt/slides/slide2.xml', (await zip.file('ppt/slides/slide2.xml')!.async('string')).replace('<p:sld ', '<p:sld show="0" '))
  fs.writeFileSync(file, await zip.generateAsync({type:'nodebuffer'}))
  const preview = await buildDocumentRichPreview(file)
  if (preview.kind !== 'pptx') throw new Error(JSON.stringify(preview).slice(0,250))
  expect(preview.slides[0]).toMatchObject({ index:1, hidden:true, title:'场景 2 的核心规则' })
  expect(preview.slides[1].notes).toContain('仅供内部使用的备注')
  const parsed = await parseLocalFile(file,'顺序.pptx')
  expect(parsed.chunks).toHaveLength(7)
  expect(parsed.chunks[0].originAnchor).toContain('P2 · 场景 1')
  expect(parsed.fullText).toContain('上海 | 200')
  expect(parsed.fullText).toContain('二月=185')
  expect(parsed.fullText).toContain('【讲者备注')
  expect(parsed.fullText).not.toContain('场景 2')
  expect(parsed.warnings.join(' ')).toContain('隐藏页')
  expect(() => verifySlideItems([{ title:'测试',content:'仅供核实的说明',cardType:'业务规则',originAnchor:'P1',confidence:90 }],parsed.chunks,false)).toThrow('页码无效')
})

it('covers later slides, validates page citations, reuses unchanged groups and separates presales proposals', async () => {
  const { kb, files, scan, curate } = setup()
  const file = await deck('售前演示.pptx')
  expect((await previewDirectoryScan({rootPath:root})).stats.pptx).toBe(1)
  expect(await scan()).toMatchObject({parsedFiles:1,keyFilesCount:1})
  expect(files()[0]).toMatchObject({docRole:'key',parseStatus:'parsed'})
  const model = vi.spyOn(service.gateway, 'completeText').mockImplementation(async req => {
    const text = req.messages[1].content
    const last = text.includes('P8 · ')
    const content = last ? (text.includes('修订后') ? '修订后需要经理审批' : '必须经二级审批') : '核对实际销量与目标的偏差'
    return {providerName:'mock', text:JSON.stringify([{title:'规则示例',cardType:'业务规则',content,originAnchor:last?'P7-P8':'P1'}])}
  })
  expect(await curate()).toMatchObject({createdCards:2})
  expect(model).toHaveBeenCalledTimes(2)
  expect(model.mock.calls[1][0].messages[1].content).toContain('尾页关键审批规则')
  expect(kb.listCards().every(c => c.cardType === '待确认项')).toBe(true)
  expect(kb.listCards().some(c => c.originAnchor.startsWith('P7、P8'))).toBe(true)
  expect(await curate()).toMatchObject({createdCards:0,duplicateCards:2})
  expect(model).toHaveBeenCalledTimes(2)
  await deck(path.basename(file), '修订后尾页审批结论')
  const future = new Date(Date.now() + 10000)
  fs.utimesSync(file, future, future)
  await scan(true)
  expect(await curate()).toMatchObject({createdCards:1,duplicateCards:1})
  expect(model).toHaveBeenCalledTimes(3)
  expect(model.mock.calls[2][0].messages[1].content).not.toContain('场景 1')
})

it('migrates old default mounts only, leaves other files intact on targeted scan, and exposes failed decks', async () => {
  const {kb,src,scan,files,curate} = setup()
  const special = kb.createSource({ tier:'personal', rootPath:path.join(root,'其他'), name:'单独挂载',includeExts:['md'] })
  const db = service.dbCtx.db
  db.prepare('UPDATE data_sources SET include_exts_json=? WHERE id=?').run('["docx","xlsx","xls","csv","pdf","md","txt","code"]',src.id)
  db.exec('DROP TABLE slide_batches; DELETE FROM schema_migrations WHERE version=8')
  runMigrations(db)
  runMigrations(db)
  expect(kb.getSource(src.id)?.includeExts).toContain('pptx')
  expect(kb.getSource(special.id)?.includeExts).toEqual(['md'])
  fs.writeFileSync(path.join(root,'资料.md'),'仅做编目')
  await scan()
  fs.writeFileSync(path.join(root,'损坏.pptx'),'not a deck')
  const large = path.join(root,'大文件.pptx')
  fs.closeSync(fs.openSync(large,'w'))
  fs.truncateSync(large,51*1024*1024)
  expect(await scan(true)).toMatchObject({removedFiles:0,failedFiles:2,totalScanned:2})
  expect(files().find(f => f.ext === '.md')?.isRemoved).toBe(false)
  expect(files().find(f => f.relPath === '大文件.pptx')?.docReason).toContain('50 MB')
  expect(files().find(f => f.relPath === '损坏.pptx')?.docReason).toContain('加密')
  expect(kb.getSource(src.id)?.stats.total).toBe(3)
  const model = vi.spyOn(service.gateway,'completeText').mockResolvedValue({ providerName:'mock', text:'[]' })
  await curate()
  expect(model).toHaveBeenCalledTimes(1)
})

it('pauses at file boundaries, preserves a unique moved deck ID and never imports product subprojects', async () => {
  const {kb,src,scan,files,curate} = setup()
  const file = await deck('原始.pptx')
  const outside = path.join(root,'项目实施')
  fs.mkdirSync(outside)
  fs.copyFileSync(file,path.join(outside,'原始.pptx'))
  await expect(syncDataSource(service.repos,null,src,{stop:()=>true})).rejects.toThrow('编目已暂停')
  expect(files()).toHaveLength(0)
  expect(await scan()).toMatchObject({skippedProjectFiles:1,parsedFiles:1})
  const active = files().find(f=>!f.projectReference)!
  vi.spyOn(service.gateway,'completeText').mockResolvedValue({providerName:'mock',text:JSON.stringify([
    {title:'幻觉页',cardType:'业务规则',content:'没有来源的杜撰结论',originAnchor:'P999'}
  ])})
  expect((await curate()).lastLlmError).toContain('页码无效')
  expect(kb.listCards().every(c => !c.content.includes('杜撰结论'))).toBe(true)
  fs.renameSync(file,path.join(root,'改名.pptx'))
  expect(await scan()).toMatchObject({removedFiles:0})
  expect(files().find(f=>f.relPath==='改名.pptx')?.id).toBe(active.id)
  expect(kb.listCards().every(c => c.originLabel.startsWith('改名.pptx'))).toBe(true)
})

it('requires archive assignment before mixed-source extraction', async () => {
  const {src} = setup()
  const mixed = { ...src, mixed: true }
  const model = vi.spyOn(service.gateway,'completeText')
  await expect(syncDataSource(service.repos, service.gateway, mixed, {extractMode:'key_only',useLlm:true})).rejects.toThrow('整理与提炼')
  await expect(curateSelectedFiles(service.repos, service.gateway, mixed, [])).rejects.toThrow('整理与提炼')
  await expect(syncDataSource(service.repos, service.gateway, mixed, {extractMode:'catalog_only'})).resolves.toMatchObject({createdCards:0})
  expect(model).not.toHaveBeenCalled()
})

it('keeps an image-only deck discoverable for opt-in OCR and never classifies it as noise', async () => {
  const {kb,scan,curate} = setup()
  const show = new pptxgen()
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg=='
  show.addSlide().addImage({ data:'data:image/png;base64,' + png, x:1,y:1,w:1,h:1 })
  await show.writeFile({ fileName:path.join(root,'图示集.pptx') })
  await scan()
  const [item] = kb.listKeyDocuments()
  expect(item.docReason).toContain('本地 OCR')
  expect(kb.getFileChunks(item.id)).toHaveLength(0)
  const preview = await buildDocumentRichPreview(item.absPath, [{originAnchor:'P1',content:'【图片 OCR，待核实】可检索的图片文本'}])
  expect(preview).toMatchObject({kind:'pptx',slides:[{ocr:['可检索的图片文本']}]})
  const model = vi.spyOn(service.gateway,'completeText')
  expect(await curate()).toMatchObject({skippedLowSignal:1,createdCards:0})
  expect(model).not.toHaveBeenCalled()
})

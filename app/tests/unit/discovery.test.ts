import { describe, expect, it, vi } from 'vitest'
import type { DiscoveryFile } from '../../src/shared/archive'
import type { Product, Project, WorkLine } from '../../src/shared/types/domain'
import { discover } from '../../src/worker/ingestion/discovery'
import type { ModelRequest } from '../../src/worker/models/types'

function file(path: string, text = '', patch: Partial<DiscoveryFile> = {}): DiscoveryFile {
  return { id: path, path, text, key: true, category: '关键文档', hash: path, ...patch }
}

const product: Product = { id: 'p', name: '云川计划', description: '', currentVersion: 'V1', createdAt: '', updatedAt: '' }
function project(id: string, name: string, line: WorkLine, client = '龙和集团'): Project {
  return {
    id, name, line, profile: { client, scope:'', sponsor:'', status:'', risks:'' },
    productId: product.id, stageIdx: 0, color:'', stages:[], isArchived:false, description:'', createdAt:'', updatedAt:''
  }
}

const ops = project('ops', '龙和集团 · 交付实施', '交付实施')
const sale = project('sale', '龙和集团 · 售前', '售前')
const plan = project('plan', '云川计划 · 版本规划', '产品', '')

describe('mixed archive discovery', () => {
  it('isolates product standards, roadmap, presales and customer delivery, including strong aliases', async () => {
    const { rows } = await discover([
      file('云川计划/标准版产品手册.pptx'),
      file('云川计划/版本规划/路线图.pptx'),
      file('龙和集团/售前/报价方案.pptx', '客户：龙和集团\n推荐云川计划'),
      file('龙和集团/交付实施/启动方案.pptx', '客户：龙和集团\n使用云川计划'),
      file('特殊代号/验收清单.xlsx')
    ], [ops, sale, plan], [product], { 特殊代号: 'project:ops' })
    expect(rows.map(r => r.target)).toEqual(['product:p','project:plan','project:sale','project:ops','project:ops'])
    expect(rows.every(r => r.kind === 'match' && r.confidence === 'high')).toBe(true)
    expect(rows[4].reasons.join()).toContain('别名')
  })

  it('keeps client ambiguity, conflicting work lines and archived spaces out of auto-match', async () => {
    const a = project('a', '龙和集团 · 财务一期', '交付实施')
    const b = project('b', '龙和集团 · 仓储一期', '交付实施')
    const c = { ...project('c', '瑞祥医院 · 交付实施', '交付实施','瑞祥医院'), isArchived:true }
    const { rows } = await discover([
      file('龙和集团/验收方案.docx', '客户：龙和集团'),
      file('龙和集团/售前/上线验收方案.pptx'),
      file('瑞祥医院/交付实施/计划.docx'),
      file('龙和集团/仓储一期/验收清单.xlsx'),
      file('普通文件.md', '龙和集团和瑞祥医院的交流资料'),
      file('龙和集团/财务二期/项目实施/需求.md')
    ], [a,b,c], [], {})
    expect(rows.slice(0,3).map(r => r.kind)).toEqual(['uncertain','uncertain','uncertain'])
    expect(rows[0].candidates?.sort()).toEqual(['project:a','project:b'])
    expect(rows[3]).toMatchObject({ target:'project:b', confidence:'high' })
    expect(rows[4].target).toBeUndefined()
    expect(rows[5].confidence).not.toBe('high')
  })

  it('distinguishes project identifiers and rejects contradictory identifiers', async () => {
    const a = { ...ops, description:'项目编号 P-2026-001' }
    const { rows } = await discover([file('验收计划.md', '项目编号 P-2026-001'), file('龙和集团/交付实施/验收计划.md','项目编号 P-2026-002')], [a], [], {})
    expect(rows[0]).toMatchObject({ target:'project:ops', confidence:'high' })
    expect(rows[1].target).toBeUndefined()
  })

  it('suggests handoff instead of mixing signed delivery work into presales promises', async () => {
    const { rows } = await discover(['启动','需求','验收'].map(t =>
      file('龙和集团/实施项目/' + t + '.docx', '客户：龙和集团\n项目启动')), [sale], [product], {})
    expect(rows[0]).toMatchObject({kind:'new', confidence:'medium', draft:{line:'交付实施', handoffId:'sale', productId:'p'}})
    expect(rows[0].target).toBeUndefined()
  })

  it('builds a grounded, industry-independent brief with independent content and stage evidence', async () => {
    const docs = ['项目启动','接口联调','上线培训'].map(t => file('海林医院/交付实施/' + t + '.docx',
      '客户：海林医院\n项目名称：门诊预约升级\n' + t))
    const { rows } = await discover(docs, [], [], {})
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({kind:'new',confidence:'high',draft:{line:'交付实施',client:'海林医院',stage:'上线培训'}})
    expect(rows[0].draft?.name).toContain('门诊预约升级')
    expect(rows[0].draft?.scope).toContain('接口联调')
  })

  it('keeps duplicate exports, file copies, revisions and reference-only files from inflating maturity', async () => {
    const dir = '海林医院/售前/'
    const { rows } = await discover([
      file(dir + '报价v1.0.xlsx'),file(dir + '报价v2.1.xlsx'),file(dir + '报价最终版.xlsx'),
      file(dir + '合同.pdf', '', {hash:'a'}),file(dir + '会议纪要.docx','',{hash:'a'}),
      file(dir + '需求.pptx', '', {key:false})
    ], [], [], {})
    expect(rows.every(r => r.kind === 'potential')).toBe(true)
    expect(rows[0].reasons.join()).toContain('2 份关键文档')
  })

  it('allows review of one comprehensive blueprint, never automatic creation from a single deck', async () => {
    const { rows } = await discover([
      file('海林医院/交付实施/整体蓝图.pptx', '客户：海林医院\n项目背景\n业务目标\n系统架构\n里程碑', {pages:15}),
      file('明朗医院/交付实施/项目方案.pptx', '客户：明朗医院\n目录', {pages:90})
    ], [], [], {})
    expect(rows[0]).toMatchObject({kind:'new',confidence:'medium'})
    expect(rows[1].kind).toBe('potential')
  })

  it('keeps client projects and unreleased roadmaps out of product standards', async () => {
    const { rows } = await discover([
      file('云川计划/客户项目/方案.pptx','云川计划'),
      file('云川计划/版本规划/路线图.pptx'),
      file('客户案例/方案.docx', '客户：甲企业\n客户：乙企业\n产品：云川计划')
    ], [], [product], {})
    expect(rows.every(r => r.kind === 'uncertain' && !r.target)).toBe(true)
  })

  it('does not treat an incidental acronym substring as a confirmed alias', async () => {
    const { rows } = await discover([file('retail/标准产品介绍.pptx')], [], [product], { AI:'product:p' })
    expect(rows[0].target).toBeUndefined()
  })

  it('reads brief fields only when explicitly documented', async () => {
    const { rows } = await discover([file('海林医院/交付实施/项目方案.md',
      '项目范围：包括挂号、退号和候诊\n项目状态：完成方案评审\n主要风险：未确认接口变更窗口')], [], [], {})
    expect(rows[0].draft).toMatchObject({scope:'包括挂号、退号和候诊',status:'完成方案评审',risks:'未确认接口变更窗口'})
  })

  it('does not create a space from a large, generically named directory', async () => {
    const { rows } = await discover(['蓝图','验收','需求','接口'].map(name =>
      file('工作目录/项目实施/项目资料/' + name + '.pptx')), [], [], {})
    expect(rows.every(r => !r.draft && r.kind === 'uncertain')).toBe(true)
  })
})

describe('bounded model evidence', () => {
  it('accepts only grounded words, never a model-assigned ID or made-up client', async () => {
    const gateway = { completeText: vi.fn(async (req: ModelRequest) => {
      expect(req.taskType).toBe('extract')
      expect(req.messages[1].content).not.toContain('龙和集团')
      return {providerName:'test', text:JSON.stringify({rows:[
        {index:1, client:'龙和集团', target:'project:ops', line:'交付实施', quote:'验收通过'},
        {index:2, client:'海林医院', line:'售前', quote:'业务洽谈'}
      ]})}
    }) }
    const { rows } = await discover([file('报告.txt'), file('纪要.md','海林医院业务洽谈')], [ops], [], {}, gateway)
    expect(rows[0].target).toBeUndefined()
    expect(rows[0].draft).toBeUndefined()
    expect(rows[1]).toMatchObject({kind:'potential',draft:{line:'售前',client:'海林医院'}})
  })

  it('reuses only unchanged input evidence across pause/resume and reevaluates aliases locally', async () => {
    const cache = {}
    const docs = Array.from({ length:11 }, (_,i) => file('代号乙/样本' + i + '.md'))
    const completeText = vi.fn(async (req:ModelRequest) => ({
      providerName:'test', text:JSON.stringify({rows:JSON.parse(req.messages[1].content).map(({index}:{index:number}) => ({index}))})
    }))
    await discover(docs,[ops],[],{}, {completeText}, cache, () => !!completeText.mock.calls.length)
    expect(completeText).toHaveBeenCalledTimes(1)
    const { rows } = await discover(docs,[ops],[],{ 代号乙:'project:ops' },{completeText},cache)
    expect(completeText).toHaveBeenCalledTimes(2)
    expect(rows[0].target).toBe('project:ops')
    await discover(docs,[ops],[],{}, {completeText}, cache)
    expect(completeText).toHaveBeenCalledTimes(2)
    await discover([{...docs[0], hash:'new'}],[ops],[],{}, {completeText}, cache)
    expect(completeText).toHaveBeenCalledTimes(3)
  })

  it('exposes model degradation while retaining local suggestions without disclosing errors', async () => {
    const docs = [file('龙和集团/交付实施/验收.xlsx')]
    const cache = {}
    const completeText = vi.fn().mockRejectedValueOnce(new Error('secret')).mockResolvedValueOnce({text:'{"rows":[]}'})
    for (let i=0; i<2; i++) {
      const { rows,warning } = await discover(docs,[ops],[],{}, {completeText},cache)
      expect(warning).toContain('本地判断')
      expect(warning).not.toContain('secret')
      expect(rows[0]).toMatchObject({kind:'match',target:'project:ops'})
      expect(cache).toEqual({})
    }
  })
})

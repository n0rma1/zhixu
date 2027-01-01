import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { duplicateGroups, inferPlacement, scopeOf } from '../../src/shared/knowledge-library'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'

let service: ZhixuCoreService
beforeEach(() => {
  service = new ZhixuCoreService('/tmp', () => {}, async (s) => s, async (s) => s, 'test', true)
})
afterEach(() => service.dispose())

function setup() {
  const { projects, kb } = service.repos
  const productId = projects.createProduct({ name: '产品甲' }).id
  const projectId = projects.createProject({ line: '交付实施', productId, name: '交付乙', profile: { client: '客户乙' } }).id
  const otherId = projects.createProject({ line: '售前', productId, name: '售前丙' }).id
  const info = { title: '补货建议计算', content: '客户乙采用定制补货策略', status: 'active', cardType: '业务规则', originLabel: '测试.md' } as const
  const a = kb.createCard({ ...info, tier: 'project', projectId, productId })
  const b = kb.createCard({ ...info, tier: 'project', projectId, productId, originLabel: '复核.md' })
  const c = kb.createCard({ ...info, tier: 'project', projectId: otherId, productId })
  const p = kb.createCard({ ...info, tier: 'product', productId })
  const m = kb.createCard({ ...info, tier: 'personal', title: '复盘方法' })
  const old = kb.createCard({ ...info, tier: 'personal', status: 'archived' })
  return { kb, a, b, c, p, m, old }
}

it('backfills only active cards locally and preserves original rows and manual paths on reload', async () => {
  const { kb, a, b, c, p, m, old } = setup()
  const model = vi.spyOn(service.gateway, 'completeText')
  const { byId } = service.getBootstrap().library
  expect(Object.keys(byId)).toHaveLength(5)
  expect(byId[old.id]).toBeUndefined()
  expect(byId[a.id]).toMatchObject({ path: '业务知识/补货调拨/补货计算', tags: ['客户差异'], method: 'local' })
  expect(byId[m.id].path).toBe('项目实施/运维与复盘')
  expect(inferPlacement(p, '08 项目实施/01 案例/规则.md').tags).toContain('实施案例')
  expect(duplicateGroups([a, b, c, p, m])).toEqual([[a, b]])
  await service.handleRpc(IPC.KB_LIBRARY_CHANGE, { action: 'favorite', id: a.id })
  service.library.change({ action: 'move', ids: [a.id, b.id], path: '规则／补货' })
  service.library.change({ action: 'folder', scope: scopeOf(a), previous: '规则', path: '计划' })
  const next = service.getBootstrap().library.byId
  expect(next[a.id]).toMatchObject({ favorite: true, path: '计划/补货', method: 'manual' })
  expect(next[c.id]).toEqual(byId[c.id])
  service.library.change({ action: 'remove', scope: scopeOf(a), path: '计划' })
  expect(service.getBootstrap().library.byId[b.id].path).toBe('未分类')
  for (const card of [a,b,c,p,m,old]) expect(kb.getCard(card.id)).toEqual(card)
  expect(model).not.toHaveBeenCalled()
})

it('isolates AI batches and atomically refuses invalid, incomplete or stale previews', async () => {
  const { a, b, c, kb } = setup()
  const field = { path: '补货/策略', tags: ['策略'], stage: '设计', summary: '建议' }
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    providerName: 'mock', text: JSON.stringify({ rows: [{ index: 1, related: [2], ...field }, { index: 2, ...field }] })
  })
  await expect(service.library.organize([a.id, c.id])).rejects.toThrow('分空间')
  expect(model).not.toHaveBeenCalled()
  const rows = await service.library.organize([a.id, b.id])
  expect(rows[0].related).toEqual([b.id])
  service.library.change({ action: 'move', ids: [b.id], path: '用户目录' })
  expect(() => service.library.change({ action: 'apply', rows })).toThrow('已有变化')
  expect(service.getBootstrap().library.byId[a.id].method).toBe('local')
  service.library.change({ action: 'apply', rows: [rows[0]] })
  expect(service.getBootstrap().library.byId[a.id].summary).toBe('建议')
  kb.updateCard(a.id, { content: '新正文' })
  expect(service.getBootstrap().library.byId[a.id].summary).toBe('')
  await expect(service.library.organize([a.id])).rejects.toThrow('不完整')
})

it('keeps originals until explicit confirmation, then exposes same-scope archived sources', async () => {
  const { a, b, c, kb } = setup()
  const draft = { ids: [a.id, b.id], kind: 'merge', local: true }
  await expect(service.library.compose({ ...draft, ids: [a.id, c.id] })).rejects.toThrow('同一')
  const preview = await service.library.compose(draft)
  expect(kb.getCard(a.id)).toEqual(a)
  kb.updateCard(b.id, { title: '补货调整' })
  expect(() => service.library.confirm(preview)).toThrow('来源已变化')
  const created = service.library.confirm(await service.library.compose(draft))
  expect(kb.getCard(b.id)).toMatchObject({ status: 'archived', supersededBy: created.id })
  expect(service.getBootstrap().library.history[created.id].map((x) => x.id).sort()).toEqual([a.id,b.id].sort())
})

it('masks product proposals and restricts comparisons to a linked baseline', async () => {
  const { a, p, c, kb } = setup()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    providerName: 'mock', text: '{"title":"通用补货","content":"支持补货策略配置"}'
  })
  await expect(service.library.compose({ kind: 'compare', ids: [a.id, c.id, p.id] })).rejects.toThrow('关联产品')
  const draft = await service.library.compose({ kind: 'product', ids: [a.id] })
  expect(model.mock.calls[0][0].messages[1].content).not.toContain('客户乙')
  const suggestion = service.library.confirm(draft)
  expect(suggestion).toMatchObject({ tier: 'product', productId: p.productId, projectId: null, versionLabel: '产品化建议' })
  expect(kb.getCard(a.id)).toEqual(a)
  await expect(service.library.compose({ kind: 'compare', ids: [a.id, suggestion.id] })).rejects.toThrow('产品基线')
  await expect(service.library.compose({ kind: 'compare', ids: [a.id, p.id] })).resolves.toMatchObject({ kind: 'compare' })
})

it('upgrades local paths once, groups planning with forecasting and ignores promotion labels', () => {
  const { kb, a, b, p, m } = setup()
  kb.updateCard(a.id, { title: '月度需求计划' })
  kb.updateCard(b.id, { title: '多组织需求预测' })
  const note = kb.createCard({ tier: 'personal', title: '统一认证下的自动登录', originLabel: '项目复盘脱敏沉淀',
    content: '检查认证凭证过期时间', cardType: '案例经验', status: 'active' })
  const local = { path: '需求计划/提报与推演', stage: '规划', method: 'local', tags: ['保留'], summary: '原摘要', favorite: true } as const
  kb.savePlacement(a.id, { ...local, tags: ['保留'] })
  kb.savePlacement(p.id, { ...local, tags: [], method: 'manual', path: '自行维护/年度规划' })
  kb.savePlacement(m.id, { ...local, tags: [], method: 'ai', path: '已审核/写作' })
  const model = vi.spyOn(service.gateway, 'completeText')
  const { byId } = service.getBootstrap().library
  expect(byId[a.id]).toEqual({ ...local, taxonomyVersion: 2, path: '业务知识/需求预测/提报与推演' })
  expect(byId[b.id].path).toBe('业务知识/需求预测/预测流程')
  expect(byId[note.id].path).toBe('数据与技术/系统架构/身份认证')
  expect(byId[p.id].path).toBe('自行维护/年度规划')
  expect(byId[m.id].path).toBe('已审核/写作')
  const writes = () => service.dbCtx.db.prepare('SELECT total_changes()').pluck().get()
  const before = writes()
  expect(service.getBootstrap().library.byId).toEqual(byId)
  expect(writes()).toBe(before)
  expect(model).not.toHaveBeenCalled()
})

it('moves entire three-level subtrees atomically and rejects a fourth level', () => {
  const { a, c } = setup()
  const scope = scopeOf(a)
  const change = service.library.change.bind(service.library)
  change({ action: 'folder', scope, path: '业务知识 > 补货调拨 ＞ 检查清单' })
  expect(() => change({ action: 'folder', scope, previous: '业务知识', path: '新建/业务知识' })).toThrow('三级')
  change({ action: 'folder', scope, previous: '业务知识/补货调拨', path: '供应链/调拨管理' })
  const { byId, folders } = service.getBootstrap().library
  expect(byId[a.id].path).toBe('供应链/调拨管理/补货计算')
  expect(byId[c.id].path).toBe('业务知识/补货调拨/补货计算')
  expect(folders).toContainEqual({ scope, path: '供应链/调拨管理/检查清单' })
  change({ action: 'remove', scope, path: '供应链' })
  expect(service.getBootstrap().library.byId[a.id].path).toBe('未分类')
})

it('uses the linked product and prior suggestions without sharing another project’s catalog', async () => {
  const { a,b,c,p } = setup()
  service.library.change({ action:'move', ids:[p.id], path:'客户运营/会员续费/提醒' })
  service.library.change({ action:'move', ids:[c.id], path:'其他项目私有分类' })
  const model = vi.spyOn(service.gateway,'completeText').mockResolvedValue({
    providerName:'mock', text:JSON.stringify({ rows:[{ index:1, path:'业务知识/会员续期/扣款', domainAliases:['会员续费'],
      stage:'运营', tags:[], summary:'会员扣款' }] })
  })
  const rows = await service.library.organize([a.id], [{ id:b.id,path:'用户运营/拉新' }, { id:c.id,path:'其他项目预览' }])
  expect(rows[0].path).toBe('客户运营/会员续费/扣款')
  const prompt = model.mock.calls[0][0].messages[1].content
  expect(prompt).toContain('用户运营/拉新')
  expect(prompt).toContain('客户运营/会员续费/提醒')
  expect(prompt).not.toContain('其他项目')
  expect(service.getBootstrap().library.byId[a.id].path).toBe('业务知识/补货调拨/补货计算')
})

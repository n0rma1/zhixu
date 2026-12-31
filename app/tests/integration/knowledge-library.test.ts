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
  expect(byId[a.id]).toMatchObject({ path: '补货计划/计算与执行', tags: ['客户差异'], method: 'local' })
  expect(byId[m.id].path).toBe('实践经验/风险与复盘')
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

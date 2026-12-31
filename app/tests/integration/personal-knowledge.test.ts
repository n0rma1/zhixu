import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'
import { extractionBatches } from '../../src/shared/personal-knowledge'
import type { PersonalKnowledgeDraft, PromotePreview } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
beforeEach(() => {
  service = new ZhixuCoreService('/tmp', () => {}, async (s) => s, async (s) => s, 'test', true)
})
afterEach(() => service.dispose())

function setup() {
  const { kb, projects } = service.repos
  const product = projects.createProduct({ name: '内部产品甲' })
  const project = projects.createProject({
    name: '交付项目乙', line: '交付实施', profile: { client: '测试客户乙' }
  })
  const data = {
    title: '内部产品甲联调',
    content: '测试客户乙联调前应检查字段映射，联系人 13800138000，https://internal.example/api',
    originLabel: '内部文件.docx',
    status: 'active', cardType: '接口与数据'
  } as const
  const a = kb.createCard({ ...data, tier: 'product', productId: product.id })
  const b = kb.createCard({ ...data, tier: 'project', projectId: project.id })
  return { kb, a, b }
}

it('allows a product card to be promoted manually with a masked title and no product binding', async () => {
  const { kb, a } = setup()
  const preview = await service.handleRpc(IPC.KB_PREVIEW_PROMOTE, { cardId: a.id }) as PromotePreview
  expect(preview.previewTitle).not.toContain('内部产品甲')
  expect(preview.previewContent).not.toMatch(/测试客户乙|13800138000|internal.example/)
  const personal = await service.handleRpc(IPC.KB_CONFIRM_PROMOTE, {
    sourceCardId: a.id, title: preview.previewTitle, content: preview.previewContent
  })
  expect(personal).toMatchObject({
    tier: 'personal', productId: null, projectId: null, promotedFromCardId: a.id,
    originLabel: '产品知识脱敏沉淀'
  })
  expect(kb.getCard(a.id)).toEqual(a)
})

it('masks both ways, separates scopes, and saves only confirmed edits once', async () => {
  const { kb, a, b } = setup()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    providerName: 'mock',
    text: '{"items":[{"index":1,"title":"测试客户乙联调","content":"联调前核对字段。"}]}'
  })
  const drafts: PersonalKnowledgeDraft[] = []
  const batches = extractionBatches([a, b])
  expect(batches).toEqual([[a.id], [b.id]])
  for (const cardIds of batches) {
    const result = await service.handleRpc(IPC.KB_EXTRACT_PERSONAL, { cardIds }) as PersonalKnowledgeDraft[]
    expect(result[0].title).not.toContain('测试客户乙')
    drafts.push(...result)
  }
  expect(kb.listCards({ tier: 'personal' })).toHaveLength(0)
  for (const [req] of model.mock.calls) {
    expect(req.messages[1].content).not.toMatch(/内部产品甲|测试客户乙|13800138000|internal.example|内部文件/)
    expect(req.messages[1].content).toContain('字段映射')
  }
  drafts[0].content = '联调前先检查字段类型和取值。'
  const input = { drafts }
  expect(await service.handleRpc(IPC.KB_CONFIRM_PERSONAL, input)).toEqual({ created: 2 })
  expect(await service.handleRpc(IPC.KB_CONFIRM_PERSONAL, input)).toEqual({ created: 0 })
  const personal = kb.listCards({ tier: 'personal' })
  expect(personal).toHaveLength(2)
  expect(personal.find((c) => c.promotedFromCardId === a.id)?.content).toBe(drafts[0].content)
  expect(kb.getCard(b.id)).toEqual(b)
})

it('rejects mixed scopes, ineligible sources and fabricated model references', async () => {
  const { kb, a, b } = setup()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    providerName: 'mock', text: '{"items":[{"index":2,"title":"标题","content":"内容"}]}'
  })
  const extract = (cardIds: string[]) => service.handleRpc(IPC.KB_EXTRACT_PERSONAL, { cardIds })
  await expect(extract([a.id, b.id])).rejects.toThrow('分批')
  kb.updateCard(b.id, { cardType: '待确认项' })
  await expect(extract([b.id])).rejects.toThrow()
  expect(model).not.toHaveBeenCalled()
  await expect(extract([a.id])).rejects.toThrow('未返回有效')
  expect(kb.listCards({ tier: 'personal' })).toHaveLength(0)
})

it('rolls back the whole batch if a source changed during review', async () => {
  const { kb, a, b } = setup()
  const drafts = [a, b].map((c) => ({
    sourceCardId: c.id, sourceUpdatedAt: c.updatedAt, title: '标题', content: '内容'
  }))
  kb.updateCard(b.id, { status: 'archived' })
  await expect(service.handleRpc(IPC.KB_CONFIRM_PERSONAL, { drafts })).rejects.toThrow()
  expect(kb.listCards({ tier: 'personal' })).toHaveLength(0)
})

it('reports upstream errors without leaking the response and retries with a task-only provider', async () => {
  const { a, kb } = setup()
  const routes = service.repos.settings.getTaskRoutes()
  const model = vi.spyOn(service.gateway, 'completeText')
    .mockRejectedValueOnce(new Error('Claude Code HTTP 502: PRIVATE_DATA'))
    .mockResolvedValueOnce({ providerName: 'codex', text: '{"items":[{"index":1,"title":"联调","content":"核对字段"}]}' })
  const extract = (providerId?: string) => service.handleRpc(IPC.KB_EXTRACT_PERSONAL, { cardIds: [a.id], providerId })
  await expect(extract()).rejects.toThrow(/^模型上游服务暂时不可用（HTTP 502）。请稍后重试，或更换本次抽取模型。$/)
  await expect(extract('deleted-provider')).rejects.toThrow('重新选择')
  await expect(extract('codex')).resolves.toMatchObject([{ sourceCardId: a.id }])
  expect(model).toHaveBeenCalledTimes(2)
  expect(model.mock.calls[1][0]).toMatchObject({ providerIdOverride: 'codex', maxServerRetries: 2 })
  expect(service.repos.settings.getTaskRoutes()).toEqual(routes)
  expect(kb.listCards({ tier: 'personal' })).toHaveLength(0)
  expect(kb.getCard(a.id)).toEqual(a)
})

it('distinguishes timeout, empty response, authentication, and rate limiting', async () => {
  const { a } = setup()
  vi.spyOn(service.gateway, 'completeText')
    .mockRejectedValueOnce(new DOMException('Timeout','TimeoutError'))
    .mockResolvedValueOnce({ providerName: 'mock', text: '' })
    .mockRejectedValueOnce(new Error('HTTP 401'))
    .mockRejectedValueOnce(new Error('HTTP 429'))
  const extract = () => service.handleRpc(IPC.KB_EXTRACT_PERSONAL, { cardIds: [a.id] })
  for (const reason of ['180 秒','未返回内容','认证失败','请求受限']) {
    await expect(extract()).rejects.toThrow(reason)
  }
})

it('uses the configured provider timeout for Claude CLI, Codex, and Cloud across override or extract route', async () => {
  const { a } = setup()
  vi.spyOn(service.gateway, 'completeText').mockRejectedValue(new DOMException('Timeout', 'TimeoutError'))
  const extract = (providerId?: string) => service.handleRpc(IPC.KB_EXTRACT_PERSONAL, { cardIds: [a.id], providerId })
  await expect(extract('ccr')).rejects.toThrow('180 秒')
  await expect(extract('codex')).rejects.toThrow('180 秒')
  const cloud = service.repos.settings.upsertProvider({
    name: '自选模型', type: 'openai', config: { endpoint: 'https://example.test/v1', model: 'test' }
  })
  await expect(extract(cloud.id)).rejects.toThrow('120 秒')
  service.repos.settings.setTaskRoute('extract', 'codex')
  await expect(extract()).rejects.toThrow('180 秒')
  const ccr = service.repos.settings.getProvider('ccr')!
  service.repos.settings.upsertProvider({
    id: ccr.id, name: ccr.name, type: ccr.type,
    config: { ...ccr.config, timeoutMs: 90_000 },
    isDefault: ccr.isDefault, maskEnabled: ccr.maskEnabled, status: ccr.status
  })
  await expect(extract('ccr')).rejects.toThrow('90 秒')
})

it('previews a reusable personal domain, rejects sensitive category names and persists only on confirmation', async () => {
  const { kb,a,b } = setup()
  const model = vi.spyOn(service.gateway, 'completeText')
  for (const [card, categoryPath] of [[a,'业务知识/需求计划/滚动修订'], [b,'测试客户乙/私有目录']] as const) {
    model.mockResolvedValueOnce({ providerName:'mock', text:JSON.stringify({items:[
      { index:1, title:'按月修订',content:'每月核对差异及原因。', categoryPath }
    ]}) })
    const drafts = await service.handleRpc(IPC.KB_EXTRACT_PERSONAL, {cardIds:[card.id]}) as PersonalKnowledgeDraft[]
    if (card === b) {
      expect(drafts[0].categoryPath).toBeUndefined()
      continue
    }
    expect(drafts[0].categoryPath).toBe('业务知识/需求预测/滚动修订')
    expect(kb.listCards({ tier:'personal' })).toHaveLength(0)
    await service.handleRpc(IPC.KB_CONFIRM_PERSONAL, {drafts})
    const [created] = kb.listCards({ tier:'personal' })
    expect(service.getBootstrap().library.byId[created.id].path).toBe(drafts[0].categoryPath)
  }
})

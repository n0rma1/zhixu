import { afterEach, beforeEach, expect, it } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipc/channels'
import { isLinkedSource, isWorkspaceCard } from '../../src/shared/project-knowledge'
import type { CatalogedFile, KnowledgeTier, Project } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
beforeEach(() => {
  service = new ZhixuCoreService('/tmp', () => {}, async (s) => s, async (s) => s, 'test', true)
})
afterEach(() => service.dispose())

function add(name: string, tier: KnowledgeTier, productId?: string, projectId?: string) {
  const { kb } = service.repos
  const scope = { tier, projectId, productId }
  const source = kb.createSource({ name, rootPath: '/tmp/' + name, ...scope })
  const rawFileId = kb.upsertRawFile({
    sourceId: source.id, relPath: name + '.md', absPath: source.rootPath + '/' + name + '.md',
    ext: 'md', fileSize: 50, mtimeMs: 100, sha256: name, parseStatus: 'parsed', docRole: 'key'
  })
  return kb.createCard({
    ...scope, rawFileId, status: 'active', cardType: '业务规则',
    title: name, content: name, originLabel: name
  })
}

async function workspace(project: Project) {
  const { cards, sources } = service.getBootstrap()
  const docs = await service.handleRpc(IPC_CHANNELS.SOURCE_LIST_KEY_DOCS, {
    projectId: project.id
  }) as CatalogedFile[]
  return {
    sources: sources.filter((s) => isLinkedSource(project, s)).map((s) => s.name).sort(),
    cards: cards.filter((c) => isWorkspaceCard(project, c)).map((c) => c.title).sort(),
    docs: docs.map((d) => d.sourceName).sort()
  }
}

it('includes only the linked baseline and own project in the product workspace', async () => {
  const { projects, kb } = service.repos
  const productId = projects.createProduct({ name: 'A' }).id
  const otherId = projects.createProduct({ name: 'B' }).id
  const space = projects.createProject({ name: '产品空间', line: '产品', productId })
  const delivery = projects.createProject({ name: '同产品交付', line: '交付实施', productId })
  const blank = projects.createProject({ name: '未关联', line: '产品' })
  const baseline = add('baseline', 'product', productId)
  add('other', 'product', otherId)
  add('personal', 'personal')
  add('own', 'project', undefined, space.id)
  add('client', 'project', productId, delivery.id)
  const expected = ['baseline', 'own']
  expect(await workspace(space)).toEqual({ cards: expected, docs: expected, sources: expected })
  expect(await workspace(delivery)).toMatchObject({ cards: ['client'], docs: ['client'] })
  expect(await workspace(blank)).toEqual({ cards: [], docs: [], sources: [] })
  kb.updateCard(baseline.id, { status: 'archived' })
  expect(await workspace(space)).toEqual({ cards: ['own'], docs: expected, sources: expected })
})

it('uses the current product workspace for todos without moving shared cards', async () => {
  const { projects, kb, plan } = service.repos
  const productId = projects.createProduct({ name: 'A' }).id
  const projectId = projects.createProject({ name: '产品空间', line: '产品', productId }).id
  const card = add('baseline', 'product', productId)
  await service.handleRpc(IPC_CHANNELS.KB_CARD_TO_TODO, { id: card.id, projectId })
  await service.handleRpc(IPC_CHANNELS.KB_BATCH_CARDS_TO_TODO, { ids: [card.id], projectId })
  expect(plan.listTodos({ projectId })).toHaveLength(2)
  expect(kb.getCard(card.id)).toEqual(card)
})

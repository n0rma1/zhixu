import Database from 'better-sqlite3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'
import type { ConflictMergeDraft } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { runMigrations } from '../../src/worker/db/connection'
import { INIT_SQL } from '../../src/worker/db/migrations/001_init'
import { createRepositories, type Repositories } from '../../src/worker/db/seed'

let service: ZhixuCoreService

beforeEach(() => {
  service = new ZhixuCoreService('/tmp', () => {}, async (s) => s, async (s) => s, 'test', true)
})
afterEach(() => service.dispose())

function setup({ kb, projects }: Repositories) {
  const product = projects.listProducts()[0] ?? projects.createProduct({ name: '采购系统' })
  const scope = { tier: 'product', productId: product.id } as const
  const card = { ...scope, title: '采购审批', cardType: '业务规则' } as const
  const old = kb.createCard({ ...card, status: 'active', content: '满五万元审批', originLabel: 'V1' })
  const candidate = kb.createCard({ ...card, content: '满两万元审批', originLabel: 'V2' })
  const cf = kb.createConflict({
    ...scope, businessObject: card.title, oldCardId: old.id, newCardId: candidate.id, aiAdvice: '待核对'
  })
  return { id: cf.id, old, candidate, kb }
}

it('upgrades the old SQLite constraint without losing history or open records', () => {
  const db = new Database(':memory:')
  try {
    db.exec(INIT_SQL)
    const repos = createRepositories(db, '/tmp')
    const { kb, id } = setup(repos)
    const history = kb.resolveConflict(id, 'replace', '已采纳')
    const pending = setup(repos)
    runMigrations(db)
    runMigrations(db)
    expect(kb.getConflict(id)).toEqual(history)
    expect(kb.resolveConflict(pending.id, 'keep_old').status).toBe('resolved_keep_old')
    expect(db.pragma('foreign_key_check')).toEqual([])
  } finally {
    db.close()
  }
})

it('keeps the original untouched, rejects the candidate and blocks double resolution', async () => {
  const { kb, id, old, candidate } = setup(service.repos)
  expect(kb.batchApproveQueue()).toBe(0)
  expect(kb.batchRejectQueue()).toBe(0)
  await service.handleRpc(IPC.KB_RESOLVE_CONFLICT, { id, mode: 'keep_old' })
  expect(kb.getCard(old.id)).toEqual(old)
  expect(kb.getCard(candidate.id)?.status).toBe('rejected')
  expect(kb.listConflicts()).toHaveLength(0)
  const history = await service.handleRpc(IPC.KB_LIST_CONFLICTS, { status: 'resolved' })
  expect(history).toMatchObject([{ id, status: 'resolved_keep_old', oldCard: old }])
  expect(kb.listQueue()).toHaveLength(0)
  expect(() => kb.resolveConflict(id, 'replace')).toThrow()
})

it('previews without writing and activates just the edited merge with both original sources', async () => {
  const { kb, id, old, candidate } = setup(service.repos)
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    providerName: 'mock', text: '{"title":"审批条件","content":"待确认：五万元或两万元"}'
  })
  const draft = await service.handleRpc(IPC.KB_PREVIEW_CONFLICT_MERGE, { id }) as ConflictMergeDraft
  const prompt = model.mock.calls[0][0].messages[1].content
  expect(prompt).toContain(old.content)
  expect(prompt).toContain(candidate.content)
  expect(kb.listCards()).toEqual([old])
  expect(kb.getConflict(id)?.status).toBe('open')
  draft.content = '采购审批按核准额度执行'
  await service.handleRpc(IPC.KB_RESOLVE_CONFLICT, { id, mode: 'merge', draft })
  expect(kb.getConflict(id)?.status).toBe('resolved_merge')
  const active = kb.listCards()
  expect(active).toHaveLength(1)
  expect(active[0]).toMatchObject({ content: draft.content, tier: old.tier, productId: old.productId })
  expect(active[0].originLabel).toContain('V1 + V2')
  for (const card of [old, candidate]) {
    expect(kb.getCard(card.id)).toMatchObject({
      status: 'archived', content: card.content, supersededBy: active[0].id
    })
  }
})

it('leaves the conflict open on invalid model output, missing or stale drafts', async () => {
  const { kb, id, old } = setup(service.repos)
  vi.spyOn(service.gateway, 'completeText').mockResolvedValue({ providerName: 'mock', text: '{}' })
  await expect(service.handleRpc(IPC.KB_PREVIEW_CONFLICT_MERGE, { id })).rejects.toThrow()
  expect(() => kb.resolveConflict(id, 'merge')).toThrow()
  const draft = { title: '标题', content: '整合', revision: kb.getOpenConflict(id).revision }
  kb.updateCard(old.id, { content: '原文已修订' })
  expect(() => kb.resolveConflict(id, 'merge', '', draft)).toThrow('原文已变化')
  expect(kb.getConflict(id)?.status).toBe('open')
  expect(kb.listCards()).toHaveLength(1)
})

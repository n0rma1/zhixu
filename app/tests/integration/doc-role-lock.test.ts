import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '../../src/shared/ipc/channels'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { runMigrations } from '../../src/worker/db/connection'
import { curateSelectedFiles, syncDataSource } from '../../src/worker/ingestion/scanner'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-docrole-'))
  service = new ZhixuCoreService(root, () => { }, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

const KEY_TEXT =
  '本系统为冷雾蓝灰后台管理平台，覆盖权限、工单与报表三大模块。需求范围包含多租户隔离、审批流配置与数据看板，非功能需求明确响应时间与并发上限，供评审与开发基线使用。'

function write(name: string, content: string) {
  const target = path.join(root, name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
}
const mount = () => service.repos.kb.createSource({ rootPath: root, tier: 'personal', name: '测试目录' })

const syncAndMount = async () => {
  write('项目/需求规格说明书.md', KEY_TEXT)
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const file = service.repos.kb.getRawFilesBySource(src.id)[0]
  expect(file.docRole).toBe('key')
  return { src, file }
}

const updateRole = (payload: Record<string, unknown>) =>
  service.handleRpc(IPC_CHANNELS.SOURCE_UPDATE_FILE_ROLE, payload) as Promise<{ updated: number; archivedCards: number }>

it('re-runs migration 013 idempotently and restores doc_role_locked', () => {
  const db = service.dbCtx.db
  db.exec('DELETE FROM schema_migrations WHERE version=13')
  db.exec('ALTER TABLE raw_files DROP COLUMN doc_role_locked')
  runMigrations(db)
  runMigrations(db)
  const cols = (db.prepare('PRAGMA table_info(raw_files)').all() as Array<{ name: string }>).map(c => c.name)
  expect(cols).toContain('doc_role_locked')
})

it('demote writes doc_role_locked=1 and survives unchanged and changed re-scans', async () => {
  const { src, file } = await syncAndMount()

  const res = await updateRole({ rawFileIds: [file.id], docRole: 'reference' })
  expect(res.updated).toBe(1)

  // The row leaves the key view and lands in the demoted view with its cards intact.
  expect(service.repos.kb.listKeyDocuments({ sourceId: src.id }).map(f => f.id)).not.toContain(file.id)
  const demoted = service.repos.kb.listDemotedDocuments({ sourceId: src.id })
  expect(demoted.map(f => f.id)).toContain(file.id)
  expect(demoted[0].docRoleLocked).toBe(true)
  expect(demoted[0].docReason).toContain('人工')

  // Fast path (unchanged mtime/size): lock survives.
  await syncDataSource(service.repos, null, src)
  let after = service.repos.kb.getRawFilesBySource(src.id)[0]
  expect(after.docRole).toBe('reference')
  expect(after.docRoleLocked).toBe(true)

  // Full re-parse (content changed): role, score and manual reason stay locked.
  write('项目/需求规格说明书.md', KEY_TEXT + '\n\n补充：新增多租户隔离与审批流配置要求。')
  await syncDataSource(service.repos, null, src)
  after = service.repos.kb.getRawFilesBySource(src.id)[0]
  expect(after.docRole).toBe('reference')
  expect(after.docRoleLocked).toBe(true)
  expect(after.docReason).toContain('人工')
})

it('scan-time AI classification never overrides a locked role', async () => {
  const { src, file } = await syncAndMount()
  await updateRole({ rawFileIds: [file.id], docRole: 'noise' })

  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValue({
    text: JSON.stringify({ items: [{ index: 0, category: '蓝图方案', reason: '正文判定' }] }),
    providerName: 'mock'
  })
  write('项目/需求规格说明书.md', KEY_TEXT + '\n\n更新：调整接口字段映射与验收标准。')
  const report = await syncDataSource(service.repos, service.gateway, src, { useLlm: true })
  // The locked row is not even offered to the model.
  expect(model).not.toHaveBeenCalled()
  expect(report.aiClassifiedFiles).toBe(0)
  const after = service.repos.kb.getRawFilesBySource(src.id)[0]
  expect(after.docRole).toBe('noise')
  expect(after.docRoleLocked).toBe(true)
})

it('dismissal archives linked active cards only when archiveCards is set', async () => {
  const { file } = await syncAndMount()
  const direct = service.repos.kb.createCard({
    tier: 'personal', rawFileId: file.id, cardType: '业务规则', status: 'active',
    title: '直链规则卡', content: '关键业务规则内容，用于验证归档行为。', originLabel: '测试出处'
  })
  const linked = service.repos.kb.createCard({
    tier: 'personal', cardType: '业务规则', status: 'active',
    title: '来源链接卡', content: '通过来源表关联到该文档的规则内容。', originLabel: '测试出处'
  })
  service.repos.kb.linkCardSource(linked.id, file.id, file.sha256, '§1')
  const pending = service.repos.kb.createCard({
    tier: 'personal', rawFileId: file.id, cardType: '业务规则', status: 'pending_review',
    title: '待确认卡', content: '尚在复核队列，不随舍弃归档。', originLabel: '测试出处'
  })

  const cataloged = service.repos.kb.getCatalogedFileById(file.id)!
  expect(cataloged.cardCount).toBe(3)
  expect(cataloged.activeCardCount).toBe(2)

  // Dismissal without archiveCards keeps every card.
  await updateRole({ rawFileIds: [file.id], docRole: 'noise' })
  expect(service.repos.kb.getCard(direct.id)!.status).toBe('active')

  // Dismissal with archiveCards: true archives only the active ones and clears FTS.
  const res = await updateRole({ rawFileIds: [file.id], docRole: 'noise', archiveCards: true })
  expect(res.updated).toBe(1)
  expect(res.archivedCards).toBe(2)
  expect(service.repos.kb.getCard(direct.id)!.status).toBe('archived')
  expect(service.repos.kb.getCard(linked.id)!.status).toBe('archived')
  expect(service.repos.kb.getCard(pending.id)!.status).toBe('pending_review')
  const ftsRow = service.dbCtx.db.prepare('SELECT 1 FROM knowledge_cards_fts WHERE card_id=?').get(direct.id)
  expect(ftsRow).toBeUndefined()
})

it('demote to reference preserves cards even when archiveCards is requested', async () => {
  const { file } = await syncAndMount()
  const card = service.repos.kb.createCard({
    tier: 'personal', rawFileId: file.id, cardType: '业务规则', status: 'active',
    title: '保留规则卡', content: '设为非关键时知识卡片保持不动。', originLabel: '测试出处'
  })
  const res = await updateRole({ rawFileIds: [file.id], docRole: 'reference', archiveCards: true })
  expect(res.updated).toBe(1)
  expect(res.archivedCards).toBe(0)
  expect(service.repos.kb.getCard(card.id)!.status).toBe('active')
})

it('restore returns the row to the key view and keeps it locked', async () => {
  const { src, file } = await syncAndMount()
  await updateRole({ rawFileIds: [file.id], docRole: 'noise' })
  expect(service.repos.kb.listKeyDocuments({ sourceId: src.id }).map(f => f.id)).not.toContain(file.id)

  const res = await updateRole({ rawFileIds: [file.id], docRole: 'key' })
  expect(res.updated).toBe(1)
  const after = service.repos.kb.getRawFilesBySource(src.id)[0]
  expect(after.docRole).toBe('key')
  expect(after.docRoleLocked).toBe(true)
  expect(service.repos.kb.listKeyDocuments({ sourceId: src.id }).map(f => f.id)).toContain(file.id)
  expect(service.repos.kb.listDemotedDocuments({ sourceId: src.id }).map(f => f.id)).not.toContain(file.id)

  // The restored row stays a key document on later scans (locked against re-grading).
  write('项目/需求规格说明书.md', KEY_TEXT + '\n\n更新：补充上线切流窗口与回滚预案。')
  await syncDataSource(service.repos, null, src)
  expect(service.repos.kb.getRawFilesBySource(src.id)[0].docRole).toBe('key')
})

it('skips dismissed files during bulk extraction and curation', async () => {
  const { src, file } = await syncAndMount()
  await updateRole({ rawFileIds: [file.id], docRole: 'noise' })

  const report = await syncDataSource(service.repos, null, src, { extractMode: 'all' })
  expect(report.createdCards).toBe(0)
  expect(service.repos.kb.listCards({ status: 'active' })).toHaveLength(0)

  const curate = await curateSelectedFiles(service.repos, null, service.repos.kb.getSource(src.id)!, [file.id])
  expect(curate.createdCards).toBe(0)
  expect(curate.skippedLowSignal).toBe(1)
})

it('updates roles in batch over IPC and rejects invalid payloads', async () => {
  write('项目/需求规格说明书.md', KEY_TEXT)
  write('项目/总体蓝图方案.md', KEY_TEXT)
  const src = mount()
  await syncDataSource(service.repos, null, src)
  const files = service.repos.kb.getRawFilesBySource(src.id)
  expect(files).toHaveLength(2)

  const res = await updateRole({ rawFileIds: files.map(f => f.id), docRole: 'reference' })
  expect(res.updated).toBe(2)
  expect(service.repos.kb.listDemotedDocuments({ sourceId: src.id })).toHaveLength(2)

  await expect(updateRole({ rawFileIds: [], docRole: 'key' })).rejects.toThrow('请选择需要调整的文档')
  await expect(updateRole({ rawFileIds: [files[0].id], docRole: 'garbage' })).rejects.toThrow('无效的文档角色')
})

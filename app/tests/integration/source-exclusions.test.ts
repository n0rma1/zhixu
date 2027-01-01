import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import chokidar, { type FSWatcher } from 'chokidar'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_EXCLUDE_RULES, LEGACY_EXCLUDE_RULES } from '../../src/shared/source-exclusions'
import { SourceCreateSchema } from '../../src/shared/schemas'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { runMigrations } from '../../src/worker/db/connection'
import { curateSelectedFiles, previewDirectoryScan, syncDataSource } from '../../src/worker/ingestion/scanner'
import { buildIgnoreFilter } from '../../src/worker/ingestion/source-exclusions'
import { SourceWatcherManager } from '../../src/worker/ingestion/watcher'

let service: ZhixuCoreService
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-exclusions-'))
  service = new ZhixuCoreService(root, () => { }, async s => s, async s => s, 'test', true)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})
const source = (excludeRules?: string) => service.repos.kb.createSource({
  rootPath: root, tier: 'personal', name: '测试目录', excludeRules
})
function write(name: string) {
  const target = path.join(root, name)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, '资料内容仅用于过滤测试。')
}

it('uses the same editable rules for previews, nested scanner paths and new mounts', async () => {
  const files = [
    '.tmp/test.md', '_tmp/test.md', '_tmp_date.md', '_tmp-abc/test.md', '_tmp.txt',
    '.claude/settings.json', '.codex/skills/test.md', '.agent/conf.txt', '.agents/rules.md',
    '.cursor/config.md', '.gemini/tools.md', '.windsurf/test.md', 'CLAUDE.md',
    'claude.local.md', 'AGENTS.md', 'AGENTS.override.md', 'GEMINI.md', '.claude.json',
    '.cursorrules', '.windsurfrules', '.github/copilot-instructions.md', '~$draft.md', 'node_modules/readme.md'
  ]
  const filter = buildIgnoreFilter()
  for (const file of files) {
    expect(filter.ignores(file), file).toBe(true)
    expect(filter.ignores('子目录/资料/' + file), file).toBe(true)
    write('项目/' + file)
  }
  const kept = ['Claude 方案.md', 'temp业务文件.md', '2026_tmp.md', '项目/.github/README.md', '项目/AGENTS 培训.md', 'build方案.md']
  for (const file of kept) write(file)
  const mounted = source()
  expect(mounted.excludeRules).toBe(DEFAULT_EXCLUDE_RULES)
  expect(SourceCreateSchema.parse({ name: '测试', tier: 'personal', rootPath: root }).excludeRules).toBe(DEFAULT_EXCLUDE_RULES)
  expect((await previewDirectoryScan({ rootPath: root })).samplePaths.sort()).toEqual(kept.sort())
  expect((await syncDataSource(service.repos, null, mounted)).parsedFiles).toBe(kept.length)
  expect(service.repos.kb.listCatalogedFiles(mounted.id).map(f => f.relPath).sort()).toEqual(kept.sort())
})

it('upgrades only exact former defaults and keeps earlier cards for newly excluded files', async () => {
  const { kb } = service.repos
  const old = source(LEGACY_EXCLUDE_RULES)
  const custom = source(LEGACY_EXCLUDE_RULES + ', 专属/')
  const customBlank = source('')
  write('项目/CLAUDE.md')
  await syncDataSource(service.repos, null, old)
  const [file] = kb.getRawFilesBySource(old.id)
  const card = kb.createCard({
    tier: 'personal', rawFileId: file.id, title: '历史条目', content: '保留既有知识',
    cardType: '业务规则', status: 'active', originLabel: file.relPath
  })
  const db = service.dbCtx.db
  db.exec('DELETE FROM schema_migrations WHERE version=10')
  db.exec('ALTER TABLE data_sources DROP COLUMN skip_archived')
  runMigrations(db)
  runMigrations(db)
  const current = kb.getSource(old.id)!
  expect(current.excludeRules).toBe(DEFAULT_EXCLUDE_RULES)
  expect(kb.getSource(custom.id)?.excludeRules).toBe(custom.excludeRules)
  expect(kb.getSource(customBlank.id)?.excludeRules).toBe('')
  const model = vi.spyOn(service.gateway, 'completeText')
  expect(await syncDataSource(service.repos, service.gateway, current, { extractMode: 'all', useLlm: true }))
    .toMatchObject({ totalScanned: 0, removedFiles: 0 })
  expect(await curateSelectedFiles(service.repos, service.gateway, current, [file.id])).toMatchObject({ processedFiles: 0 })
  expect(model).not.toHaveBeenCalled()
  expect(kb.getRawFilesBySource(old.id)[0].isRemoved).toBe(false)
  expect(kb.getCard(card.id)).toEqual(card)
})

it('honors selected exceptions and custom directory rules in the watcher, including deleted paths', async () => {
  const rules = DEFAULT_EXCLUDE_RULES + '，客户保密/\n!AGENTS.md'
  const mounted = source(rules)
  const excluded = path.join(root, '子目录/客户保密/决策.md')
  const kept = path.join(root, '子目录/AGENTS.md')
  write('子目录/客户保密/决策.md')
  write('子目录/AGENTS.md')
  expect((await previewDirectoryScan({ rootPath: root, excludeRules: rules })).samplePaths).toEqual(['子目录/AGENTS.md'])
  vi.useFakeTimers()
  const watcher = Object.assign(new EventEmitter(), { close: async () => { } })
  const watch = vi.spyOn(chokidar, 'watch').mockReturnValue(watcher as unknown as FSWatcher)
  const changed = vi.fn()
  const manager = new SourceWatcherManager(changed)
  manager.watchSource(mounted)
  const ignored = watch.mock.calls[0][1]?.ignored as (file: string, stat?: fs.Stats) => boolean
  expect(ignored(root)).toBe(false)
  expect(ignored(path.dirname(excluded), fs.statSync(path.dirname(excluded)))).toBe(true)
  expect(ignored(kept)).toBe(false)
  watcher.emit('unlink', excluded)
  watcher.emit('add', kept)
  vi.advanceTimersByTime(1600)
  expect(changed).toHaveBeenCalledWith(mounted.id, [kept])
  watcher.emit('change', kept)
  manager.clearPending(mounted.id)
  vi.advanceTimersByTime(1600)
  expect(changed).toHaveBeenCalledTimes(1)
  manager.closeAll()
})
it('upgrades databases where version 10 was already applied', () => {
  const standard = source(DEFAULT_EXCLUDE_RULES)
  const custom = source('custom/')
  const db = service.dbCtx.db
  db.exec('DELETE FROM schema_migrations WHERE version=11')
  db.exec('ALTER TABLE data_sources DROP COLUMN skip_archived')
  runMigrations(db)
  expect(service.repos.kb.getSource(standard.id)?.skipArchived).toBe(true)
  expect(service.repos.kb.getSource(custom.id)?.skipArchived).toBe(false)
  db.prepare('UPDATE data_sources SET skip_archived=0 WHERE id=?').run(standard.id)
  db.exec('DELETE FROM schema_migrations WHERE version=11')
  runMigrations(db)
  expect(service.repos.kb.getSource(standard.id)?.skipArchived).toBe(false)
})

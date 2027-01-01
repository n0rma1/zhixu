import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import JSZip from 'jszip'
import pptxgen from 'pptxgenjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { curateSelectedFiles, previewDirectoryScan, syncDataSource } from '../../src/worker/ingestion/scanner'
import type { DataSource } from '../../src/shared/types/domain'

let service: ZhixuCoreService
let source: DataSource
let root: string
let controller: AbortController
const reason = new Error('测试取消')
const cancel = () => controller.abort(reason)
const write = (name: string) => fs.writeFileSync(path.join(root, name), ('# 业务规则\n未确认的申请必须经过复核。\n').repeat(5))
const files = () => service.repos.kb.getRawFilesBySource(source.id)
const catalog = () => syncDataSource(service.repos, null, source)
const catalogWithSignal = () => syncDataSource(service.repos, null, source, { signal: controller.signal })
const curate = () => curateSelectedFiles(service.repos, service.gateway, source, files().map(f => f.id), { signal: controller.signal })
const answer = { providerName: 'mock', text: JSON.stringify([
  { title: '申请复核', content: '未确认的申请必须经过复核。', cardType: '业务规则', originAnchor: 'P1' }
]) }

beforeEach(() => {
  controller = new AbortController()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-cancel-'))
  service = new ZhixuCoreService(root, () => {}, async s => s, async s => s, 'test', true)
  source = service.repos.kb.createSource({ tier: 'personal', rootPath: root, name: '取消测试' })
})
afterEach(() => {
  vi.restoreAllMocks()
  service.dispose()
  fs.rmSync(root, { recursive: true, force: true })
})

it('interrupts the async preview traversal and preserves the exact cancellation reason', async () => {
  for (let n = 0; n < 30; n++) write(n + '.md')
  const pending = previewDirectoryScan({ rootPath: root }, controller.signal)
  setImmediate(cancel)
  await expect(pending).rejects.toBe(reason)
  await expect(catalogWithSignal()).rejects.toBe(reason)
  expect(files()).toHaveLength(0)
})

it('yields on unchanged files without removing a missing document or replacing prior stats', async () => {
  for (let n = 0; n < 90; n++) write(n + '.md')
  await catalog()
  const before = service.repos.kb.getSource(source.id)
  const records = files()
  fs.unlinkSync(path.join(root, '89.md'))
  const progress = vi.fn((current: number) => { if (current === 1) setImmediate(cancel) })
  await expect(syncDataSource(service.repos, null, source, {signal:controller.signal, onProgress:progress})).rejects.toBe(reason)
  expect(progress.mock.calls.length).toBeLessThan(89)
  expect(files()).toEqual(records)
  expect(service.repos.kb.getSource(source.id)).toEqual(before)
  expect(await catalog()).toMatchObject({ removedFiles: 1 })
})

it('interrupts an in-flight hash without marking a failed file or removing previous chunks', async () => {
  write('a.md')
  await catalog()
  const before = files()
  const chunks = service.repos.kb.getFileChunks(before[0].id)
  fs.appendFileSync(path.join(root, 'a.md'), '修订内容')
  const streams = vi.spyOn(fs, 'createReadStream')
  await expect(syncDataSource(service.repos, null, source, {
    signal:controller.signal, onProgress:() => queueMicrotask(cancel)
  })).rejects.toBe(reason)
  expect(streams.mock.results[0].value.destroyed).toBe(true)
  expect(files()).toEqual(before)
  expect(service.repos.kb.getFileChunks(before[0].id)).toEqual(chunks)
})

it('stops slide parsing without reporting a corrupt deck or publishing partial text', async () => {
  write('演示.pptx')
  vi.spyOn(JSZip,'loadAsync').mockImplementationOnce(() => {
    setImmediate(cancel)
    return new Promise(() => {})
  })
  await expect(catalogWithSignal()).rejects.toBe(reason)
  expect(files()).toEqual([])
})

it('propagates abort to the provider and ignores a late reply without fallback or failure', async () => {
  write('a.md')
  const before = service.repos.kb.getSource(source.id)
  let finish!: (value: typeof answer) => void
  const mock = vi.spyOn(service.gateway, 'completeText').mockImplementationOnce(() => {
    setImmediate(cancel)
    return new Promise(resolve => { finish = resolve })
  })
  await expect(syncDataSource(service.repos, service.gateway, source, {
    signal: controller.signal, extractMode: 'all', useLlm: true
  })).rejects.toBe(reason)
  expect(mock.mock.calls[0][0].signal?.reason).toBe(reason)
  finish(answer)
  await new Promise(resolve => setImmediate(resolve))
  expect(files()[0]).toMatchObject({ parseStatus:'parsed', curated:false })
  expect(service.repos.kb.listCards()).toEqual([])
  expect(service.repos.kb.getSource(source.id)).toEqual(before)
  mock.mockResolvedValue(answer)
  const retry = () => syncDataSource(service.repos, service.gateway, source, { extractMode:'all', useLlm:true })
  expect(await retry()).toMatchObject({parsedFiles:0,createdCards:1})
  expect(await retry()).toMatchObject({parsedFiles:0,createdCards:0})
  expect(mock).toHaveBeenCalledTimes(2)
})

it('does not commit an earlier PPT batch when a later batch is cancelled', async () => {
  const deck = new pptxgen()
  for (let n = 0; n < 8; n++) deck.addSlide().addText('申请复核流程第 ' + n + ' 步')
  await deck.writeFile({ fileName:path.join(root,'提炼.pptx') })
  await catalog()
  const model = vi.spyOn(service.gateway, 'completeText').mockResolvedValueOnce(answer).mockImplementationOnce(async () => {
    cancel()
    throw new Error('模型异常')
  })
  await expect(curate()).rejects.toBe(reason)
  expect(model).toHaveBeenCalledTimes(2)
  expect(files()[0].curated).toBe(false)
  expect(service.repos.kb.listCards()).toEqual([])
  expect(service.dbCtx.db.prepare('SELECT COUNT(*) FROM slide_batches').pluck().get()).toBe(0)
})

it('rolls back a transaction interrupted before publishing a complete card and its evidence', async () => {
  write('a.md')
  await catalog()
  vi.spyOn(service.gateway, 'completeText').mockResolvedValue(answer)
  const kb = service.repos.kb
  const create = kb.createCard.bind(kb)
  vi.spyOn(kb, 'createCard').mockImplementationOnce(input => {
    const card = create(input)
    cancel()
    return card
  })
  await expect(curate()).rejects.toBe(reason)
  expect(kb.listCards()).toEqual([])
  expect(files()[0].curated).toBe(false)
  expect(service.dbCtx.db.prepare('SELECT COUNT(*) FROM knowledge_card_sources').pluck().get()).toBe(0)
  expect(service.dbCtx.db.prepare('SELECT COUNT(*) FROM knowledge_placements').pluck().get()).toBe(0)
})

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoScanScheduler, DEFAULT_AUTO_SCAN_INTERVAL_MS } from '../../src/worker/ingestion/auto-scan'
import type { DataSource } from '../../src/shared/types/domain'

let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu-auto-scan-'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  vi.useRealTimers()
})

const source = (id: string, overrides: Partial<DataSource> = {}): DataSource => ({
  id,
  name: id,
  rootPath: root,
  tier: 'project',
  productId: null,
  projectId: null,
  recursive: true,
  includeExts: [],
  excludeRules: '',
  skipArchived: true,
  watchMode: 'manual',
  autoApproveThreshold: null,
  status: 'active',
  stats: { docx: 0, xlsx: 0, pdf: 0, pptx: 0, md: 0, txt: 0, code: 0 },
  lastSyncAt: null,
  createdAt: '',
  updatedAt: '',
  ...overrides
})

interface TestDeps {
  sources: DataSource[]
  skipped: Set<string>
}

const deps = ({ sources, skipped }: TestDeps, scan?: (s: DataSource) => void | Promise<void>) => ({
  listSources: () => sources,
  shouldSkip: (s: DataSource) => skipped.has(s.id),
  scan: scan ?? ((s: DataSource) => { void s })
})

describe('AutoScanScheduler 后台定时兜底扫描', () => {
  it('默认间隔为 10 分钟', () => {
    expect(DEFAULT_AUTO_SCAN_INTERVAL_MS).toBe(10 * 60 * 1000)
  })

  it('对挂载目录逐一执行扫描', () => {
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('a'), source('b')], skipped: new Set() }, s => { scanned.push(s.id) })
    )
    scheduler.tick()
    expect(scanned.sort()).toEqual(['a', 'b'])
  })

  it('同一目录的扫描进行中不会被下一个 tick 重复触发（重入保护）', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('a')], skipped: new Set() }, () => { scanned.push('a'); return gate })
    )
    scheduler.tick()
    scheduler.tick()
    scheduler.tick()
    expect(scanned).toEqual(['a'])
    release()
    await gate
    await Promise.resolve()
    scheduler.tick()
    expect(scanned).toEqual(['a', 'a'])
  })

  it('shouldSkip 命中（任务执行中/归档暂停）的目录被跳过', () => {
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('busy'), source('idle')], skipped: new Set(['busy']) }, s => { scanned.push(s.id) })
    )
    scheduler.tick()
    expect(scanned).toEqual(['idle'])
  })

  it('根目录不可达时跳过，避免把全部文件误判为已删除', () => {
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('gone', { rootPath: path.join(root, 'not-exists') })], skipped: new Set() },
        s => { scanned.push(s.id) })
    )
    scheduler.tick()
    expect(scanned).toEqual([])
  })

  it('start() 按间隔触发 tick，stop() 后不再触发', async () => {
    vi.useFakeTimers()
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('a')], skipped: new Set() }, s => { scanned.push(s.id) })
    )
    scheduler.start()
    vi.advanceTimersByTime(DEFAULT_AUTO_SCAN_INTERVAL_MS)
    expect(scanned).toEqual(['a'])
    await Promise.resolve()
    await Promise.resolve()
    vi.advanceTimersByTime(DEFAULT_AUTO_SCAN_INTERVAL_MS)
    expect(scanned).toEqual(['a', 'a'])
    scheduler.stop()
    vi.advanceTimersByTime(DEFAULT_AUTO_SCAN_INTERVAL_MS * 3)
    expect(scanned).toEqual(['a', 'a'])
  })

  it('start() 幂等：重复调用不会叠加多个定时器', () => {
    vi.useFakeTimers()
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('a')], skipped: new Set() }, s => { scanned.push(s.id) })
    )
    scheduler.start()
    scheduler.start()
    vi.advanceTimersByTime(DEFAULT_AUTO_SCAN_INTERVAL_MS)
    expect(scanned).toEqual(['a'])
    scheduler.stop()
  })

  it('单目录 scan 抛错不影响其余目录，且错误被吞掉不冒泡', async () => {
    const scanned: string[] = []
    const scheduler = new AutoScanScheduler(
      deps({ sources: [source('bad'), source('good')], skipped: new Set() }, s => {
        if (s.id === 'bad') throw new Error('boom')
        scanned.push(s.id)
      })
    )
    expect(() => scheduler.tick()).not.toThrow()
    expect(scanned).toEqual(['good'])
    await Promise.resolve()
    await Promise.resolve()
    scheduler.tick()
    expect(scanned).toEqual(['good', 'good'])
  })
})

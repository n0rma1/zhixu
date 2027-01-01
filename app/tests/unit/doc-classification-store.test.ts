import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_EVENTS, type DocClassifyProgressEvent } from '../../src/shared/ipc/channels'
import type { CatalogedFile } from '../../src/shared/types/domain'
import {
  CLASSIFY_BATCH_WATCHDOG_MS,
  processedDocs,
  useDocClassification,
  type BatchAttempt,
  type ClassifyBatchCaller,
  type ClassifyBatchResult
} from '../../src/renderer/stores/docClassification'

const state = useDocClassification.getState

// 13 docs → 2 batches of [12, 1] under the shared DOC_CLASSIFY_BATCH_SIZE.
const doc = (id: string): CatalogedFile => ({
  id,
  relPath: `项目/${id}.md`,
  ext: '.md',
  parseStatus: 'parsed',
  docCategory: '核心文档',
  docCategoryMethod: 'rule'
} as CatalogedFile)
const docs13 = Array.from({ length: 13 }, (_, i) => doc(String(i)))

const ok = (ids: string[]): ClassifyBatchResult => ({
  proposals: ids.map((id) => ({
    id,
    relPath: `项目/${id}.md`,
    ext: '.md',
    oldCategory: '核心文档',
    oldMethod: 'rule',
    newCategory: '详细设计',
    reason: '按正文判断'
  })),
  providerName: 'Mock 引擎'
})

const caller = (impl: (ids: string[], index: number) => Promise<ClassifyBatchResult>): ClassifyBatchCaller =>
  async (ids, index) => impl(ids, index)

beforeEach(() => {
  vi.useFakeTimers()
  state().open(docs13)
})
afterEach(() => {
  vi.useRealTimers()
  state().dismiss()
})

it('reports batches incrementally and keeps rows from finished batches', async () => {
  const batchesSeen: string[][] = []
  await state().run(caller(async (ids, index) => {
    batchesSeen.push(ids)
    if (index === 0) {
      // Batch 2 must still be pending while batch 1 is in flight.
      const job = state().job!
      expect(job.attempts[0].status).toBe('running')
      expect(job.attempts[1].status).toBe('pending')
      expect(job.rows).toHaveLength(0)
    }
    if (index === 1) expect(state().job?.rows).toHaveLength(12)
    return ok(ids)
  }))
  expect(batchesSeen).toEqual([docs13.slice(0, 12).map((d) => d.id), ['12']])
  expect(state().job).toMatchObject({ status: 'done', totalDocs: 13, providerName: 'Mock 引擎' })
  expect(state().job?.attempts.map((a) => a.status)).toEqual(['done', 'done'])
  expect(state().job?.rows).toHaveLength(13)
  expect(processedDocs(state().job!.attempts)).toBe(13)
})

it('continues after a failed batch and retries only that batch', async () => {
  const calls: string[][] = []
  await state().run(caller(async (ids) => {
    calls.push(ids)
    if (ids[0] === '0') throw new Error('模型分类超时（90 秒未响应），本批已中止')
    return ok(ids)
  }))
  const job = state().job!
  expect(job.status).toBe('failed')
  expect(job.attempts.map((a) => a.status)).toEqual(['failed', 'done'])
  expect(job.attempts[0].error).toContain('模型分类超时')
  expect(job.rows.map((r) => r.id)).toEqual(['12'])
  expect(processedDocs(job.attempts)).toBe(13)

  await state().run(caller(async (ids) => {
    calls.push(ids)
    return ok(ids)
  }))
  expect(calls.map((ids) => ids[0])).toEqual(['0', '12', '0'])
  expect(state().job).toMatchObject({ status: 'done' })
  expect(state().job?.rows).toHaveLength(13)
})

it('never hangs forever: the watchdog fails a hung batch and the loop moves on', async () => {
  const pending = state().run(caller(() => new Promise<ClassifyBatchResult>(() => {})))
  await vi.advanceTimersByTimeAsync(CLASSIFY_BATCH_WATCHDOG_MS * 3)
  await pending
  const job = state().job!
  expect(job.status).toBe('failed')
  expect(job.attempts.map((a) => a.status)).toEqual(['failed', 'failed'])
  expect(job.attempts[0].error).toContain('等待模型响应超过 150 秒')
  expect(job.rows).toHaveLength(0)
})

it('cancel stops scheduling new batches and run resumes the unfinished ones', async () => {
  const calls: string[][] = []
  const pending = state().run(caller(async (ids, index) => {
    calls.push(ids)
    if (index === 0) state().cancel()
    return ok(ids)
  }))
  await pending
  expect(state().job).toMatchObject({ status: 'cancelled' })
  expect(calls).toHaveLength(1)
  expect(processedDocs(state().job!.attempts)).toBe(12)
  expect(state().job?.attempts[0]).toMatchObject({ status: 'failed', error: '已取消，本批结果未采用' })

  await state().run(caller(async (ids) => {
    calls.push(ids)
    return ok(ids)
  }))
  // Resume re-runs the cancelled in-flight batch plus the pending one.
  expect(calls).toHaveLength(3)
  expect(state().job).toMatchObject({ status: 'done' })
  expect(state().job?.rows).toHaveLength(13)
})

it('handleProgress pins the live stage on the in-flight batch only', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const pending = state().run(caller(async (ids, index) => {
    if (index === 0) {
      const event: DocClassifyProgressEvent = {
        stage: 'model', batchIndex: 0, docCount: 12, docNames: ['项目/0.md'], providerName: 'Mock 引擎'
      }
      state().handleProgress(event)
      expect(state().job?.attempts[0]).toMatchObject({ stage: 'model' })
      // Events for batches that are not running must be ignored.
      state().handleProgress({ ...event, batchIndex: 1 })
      expect(state().job?.attempts[1].stage).toBeUndefined()
      release()
      await gate
    }
    return ok(ids)
  }))
  await vi.advanceTimersByTimeAsync(0)
  await pending
  expect(state().job?.attempts.map((a) => a.stage)).toEqual([undefined, undefined])
  expect(state().job).toMatchObject({ status: 'done', providerName: 'Mock 引擎' })
})

it('keeps attempts aligned with the shared batch size and tracks manual exclusions', () => {
  const docs25 = Array.from({ length: 25 }, (_, i) => doc(String(i)))
  state().dismiss()
  state().open(docs25)
  const job = state().job!
  expect(job.batches).toHaveLength(3)
  expect(job.batches.map((b) => b.length)).toEqual([12, 12, 1])
  expect(job.attempts.every((a: BatchAttempt) => a.status === 'pending')).toBe(true)
  // Manually corrected docs never enter the job.
  state().dismiss()
  const manual = doc('m')
  ;(manual as unknown as { docCategoryMethod: string }).docCategoryMethod = 'manual'
  state().open([...docs25.slice(0, 3), manual])
  expect(state().job?.totalDocs).toBe(3)
})

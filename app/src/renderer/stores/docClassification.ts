import { create } from 'zustand'
import { type DocClassifyProgressEvent } from '@shared/ipc/channels'
import type { CatalogedFile, DocCategoryProposal } from '@shared/types/domain'
import { DOC_CLASSIFY_BATCH_SIZE } from '@shared/doc-categories'

export type Row = DocCategoryProposal & { selected: boolean; edited: boolean }

export type ClassifyStage = 'prepare' | 'model' | 'parse'

export const CLASSIFY_STAGE_LABEL: Record<ClassifyStage, string> = {
  prepare: '准备文档上下文',
  model: '调用模型归类',
  parse: '解析模型输出'
}

export interface BatchAttempt {
  index: number
  docIds: string[]
  docNames: string[]
  status: 'pending' | 'running' | 'done' | 'failed'
  /** Live worker stage while running (prepare → model → parse). */
  stage?: ClassifyStage
  changes: number
  durationMs?: number
  error?: string
}

export interface ClassifyBatchResult {
  proposals: DocCategoryProposal[]
  providerName?: string
}

/**
 * Injected by the dialog (mirrors usePersonalExtraction): one IPC call per
 * batch. Resolve with the worker payload, or throw with a readable reason so
 * the attempt log can show why a batch failed or timed out.
 */
export type ClassifyBatchCaller = (ids: string[], batchIndex: number) => Promise<ClassifyBatchResult>

/** Renderer watchdog per batch; the worker aborts each model call at 90s, this is a safety net above it. */
export const CLASSIFY_BATCH_WATCHDOG_MS = 150_000

interface Job {
  batches: string[][]
  attempts: BatchAttempt[]
  totalDocs: number
  rows: Row[]
  /** done = all batches finished; failed = finished with failed batches. */
  status: 'ready' | 'running' | 'cancelled' | 'failed' | 'done'
  providerName?: string
  startedAt?: number
  /** Invalidates stale loops after cancel / dismiss / reopen. */
  runSeq: number
}

interface State {
  job: Job | null
  /** Creates the job and returns false when nothing is eligible to classify. */
  open: (docs: CatalogedFile[]) => boolean
  run: (caller: ClassifyBatchCaller) => Promise<void>
  cancel: () => void
  /** Live worker stage feed (IPC_EVENTS.DOC_CLASSIFY_PROGRESS). */
  handleProgress: (event: DocClassifyProgressEvent) => void
  edit: (id: string, patch: Partial<Row>) => void
  toggleAll: (selected: boolean) => void
  dismiss: () => void
}

type WatchdogOutcome<T> = { ok: true; value: T } | { ok: false; reason: string }

/**
 * Races the batch call against a watchdog timer. Both sides settle into a
 * value (never an unhandled rejection) so a hung model call can only cost the
 * watchdog delay, never stall the loop forever.
 */
async function raceWatchdog<T>(work: Promise<T>, ms: number): Promise<WatchdogOutcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<WatchdogOutcome<T>>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, reason: `等待模型响应超过 ${Math.round(ms / 1000)} 秒，本批超时` }),
      ms
    )
  })
  const guarded = work.then(
    (value) => ({ ok: true as const, value }),
    (err) => ({ ok: false as const, reason: err instanceof Error ? err.message : String(err) })
  )
  try {
    return await Promise.race([guarded, timeout])
  } finally {
    clearTimeout(timer)
  }
}

const doneCount = (attempts: BatchAttempt[]) => attempts.filter((a) => a.status === 'done').length
const failedCount = (attempts: BatchAttempt[]) => attempts.filter((a) => a.status === 'failed').length
/** Docs of finished batches (done + failed): they have been attempted. */
export const processedDocs = (attempts: BatchAttempt[]) =>
  attempts.filter((a) => a.status === 'done' || a.status === 'failed').reduce((sum, a) => sum + a.docIds.length, 0)

export const useDocClassification = create<State>((set, get) => {
  const patchAttempt = (seq: number, index: number, patch: Partial<BatchAttempt>) => {
    const job = get().job
    if (!job || job.runSeq !== seq) return
    set({
      job: {
        ...job,
        attempts: job.attempts.map((a) => (a.index === index ? { ...a, ...patch } : a))
      }
    })
  }

  const run = async (caller: ClassifyBatchCaller) => {
    const initial = get().job
    if (!initial || initial.status === 'running' || initial.status === 'done') return
    // Resume pending batches and retry failed ones; finished batches never rerun.
    const targets = initial.attempts.filter((a) => a.status !== 'done').map((a) => a.index)
    if (!targets.length) return
    const { batches } = initial
    const seq = initial.runSeq + 1
    set({ job: { ...initial, runSeq: seq, status: 'running', startedAt: initial.startedAt || Date.now() } })

    for (const index of targets) {
      const live = get().job
      if (!live || live.runSeq !== seq || live.status !== 'running') return
      patchAttempt(seq, index, { status: 'running', stage: 'prepare', error: undefined, durationMs: undefined })
      const batchStart = Date.now()
      const outcome = await raceWatchdog(caller(batches[index], index), CLASSIFY_BATCH_WATCHDOG_MS)
      const settled = get().job
      // Cancelled, dismissed or reopened while this batch was in flight.
      if (!settled || settled.runSeq !== seq || settled.status !== 'running') return
      const durationMs = Date.now() - batchStart
      if (!outcome.ok) {
        patchAttempt(seq, index, {
          status: 'failed',
          stage: undefined,
          durationMs,
          error: outcome.reason || '未收到分类结果'
        })
        // A failed batch must never block the rest of the queue.
        continue
      }
      const proposals = outcome.value.proposals
      const rows = [...settled.rows, ...proposals.map((p) => ({ ...p, selected: true, edited: false }))]
      const attempts = settled.attempts.map((a) =>
        a.index === index
          ? { ...a, status: 'done' as const, stage: undefined, changes: proposals.length, durationMs, error: undefined }
          : a
      )
      set({
        job: {
          ...settled,
          attempts,
          rows,
          providerName: outcome.value.providerName || settled.providerName,
          status: doneCount(attempts) === attempts.length ? 'done' : 'running'
        }
      })
    }

    const job = get().job
    if (!job || job.runSeq !== seq || job.status !== 'running') return
    set({ job: { ...job, status: doneCount(job.attempts) === job.attempts.length ? 'done' : 'failed' } })
  }

  return {
    job: null,
    open(docs) {
      // Manually adjusted rows (method === 'manual') are never re-proposed.
      const eligible = docs.filter((d) => d.docCategoryMethod !== 'manual')
      const nameOf = (d: CatalogedFile) => d.relPath.split('/').pop() || d.relPath
      const byId = new Map(eligible.map((d) => [d.id, nameOf(d)]))
      const batches: string[][] = []
      for (let i = 0; i < eligible.length; i += DOC_CLASSIFY_BATCH_SIZE) {
        batches.push(eligible.slice(i, i + DOC_CLASSIFY_BATCH_SIZE).map((d) => d.id))
      }
      if (!batches.length) return false
      const attempts: BatchAttempt[] = batches.map((ids, index) => ({
        index,
        docIds: ids,
        docNames: ids.map((id) => byId.get(id) || id),
        status: 'pending',
        changes: 0
      }))
      set({
        job: {
          batches,
          attempts,
          totalDocs: eligible.length,
          rows: [],
          status: 'ready',
          runSeq: 0
        }
      })
      return true
    },
    run,
    cancel() {
      const job = get().job
      // The in-flight batch's worker-side timeout still bounds it; the loop
      // simply stops scheduling new batches. The running attempt is marked
      // failed so no batch is left showing "进行中" after the cancel.
      if (job?.status === 'running') {
        set({
          job: {
            ...job,
            runSeq: job.runSeq + 1,
            status: 'cancelled',
            attempts: job.attempts.map((a) =>
              a.status === 'running' ? { ...a, status: 'failed', stage: undefined, error: '已取消，本批结果未采用' } : a
            )
          }
        })
      }
    },
    handleProgress(event) {
      const job = get().job
      if (!job || job.status !== 'running') return
      const attempt = job.attempts[event.batchIndex]
      if (!attempt || attempt.status !== 'running') return
      set({
        job: {
          ...job,
          providerName: event.providerName || job.providerName,
          attempts: job.attempts.map((a) =>
            a.index === event.batchIndex ? { ...a, stage: event.stage } : a
          )
        }
      })
    },
    edit(id, patch) {
      const job = get().job
      if (!job) return
      set({
        job: {
          ...job,
          rows: job.rows.map((r) => {
            if (id !== '*' && r.id !== id) return r
            const next = { ...r, ...patch }
            if (patch.newCategory) next.edited = true
            return next
          })
        }
      })
    },
    toggleAll(selected) {
      const job = get().job
      if (job) set({ job: { ...job, rows: job.rows.map((r) => ({ ...r, selected })) } })
    },
    dismiss: () => set({ job: null })
  }
})

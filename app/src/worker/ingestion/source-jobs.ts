import type { SourceJobProgress } from '../../shared/ipc/channels'
import { genId } from '../db/utils'

type JobType = SourceJobProgress['jobType']
export interface SourceJob {
  signal: AbortSignal
  onProgress: (current: number, total: number, file: string) => void
}

export class SourceJobCancelled extends Error {
  readonly code = 'JOB_CANCELLED'

  constructor(type: JobType) {
    super(type === 'folder_preview' ? '已取消扫描预览' :
      type === 'card_extract' ? '已取消提炼，已入库的知识已保留' : '已取消扫描，已完成的结果已保留')
  }
}

/** A request can outlive its window. Keep the controller in the worker until it settles. */
export class SourceJobs {
  private readonly running = new Map<string, { progress: SourceJobProgress; controller: AbortController }>()

  constructor(private readonly publish: (progress: SourceJobProgress) => void) {}

  list() {
    return Array.from(this.running.values(), job => job.progress)
  }

  forSource(id: string) {
    return this.list().find(job => job.sourceId === id)
  }

  cancel(jobId: string): boolean {
    const job = this.running.get(jobId)
    if (!job) return false
    if (job.progress.status === 'cancelling') return true
    job.progress = { ...job.progress, status: 'cancelling' }
    job.controller.abort(new SourceJobCancelled(job.progress.jobType))
    this.publish(job.progress)
    return true
  }

  async run<T>(
    jobType: JobType,
    source: { id: string; name: string; requestId?: string },
    task: (job: SourceJob) => Promise<T>,
    paused?: (result: T) => boolean,
    /** silent=true 标记本地 0-Token 扫描：事件照发，但渲染层不进右下角任务队列。 */
    opts?: { silent?: boolean }
  ): Promise<T> {
    if (source.id && this.forSource(source.id)) throw new Error('该目录已有任务在执行，请等待结束或先取消')
    const controller = new AbortController()
    const { signal } = controller
    const jobId = genId('scan')
    const progress: SourceJobProgress = {
      jobId, jobType, requestId: source.requestId, sourceId: source.id, name: source.name, current: 0, total: 0,
      file: jobType === 'card_extract' ? '准备提炼' : '正在读取目录',
      status: 'running', startedAt: Date.now(), silent: opts?.silent === true || undefined
    }
    const job = { progress, controller }
    this.running.set(jobId, job)
    const onProgress = (current: number, total: number, file: string) => {
      signal.throwIfAborted()
      job.progress = { ...job.progress, current, total, file }
      this.publish(job.progress)
      signal.throwIfAborted()
    }
    let status: SourceJobProgress['status'] = 'failed'
    try {
      this.publish(progress)
      signal.throwIfAborted()
      const result = await task({ signal, onProgress })
      signal.throwIfAborted()
      status = paused?.(result) ? 'paused' : 'done'
      return result
    } catch (err) {
      // A provider may reject with its own AbortError. Only a user cancellation
      // should be reported as JOB_CANCELLED, never a provider timeout.
      if (signal.aborted) {
        status = 'cancelled'
        throw signal.reason
      }
      throw err
    } finally {
      this.running.delete(jobId)
      this.publish({ ...job.progress, status })
    }
  }
}

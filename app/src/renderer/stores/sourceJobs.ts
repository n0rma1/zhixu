import { create } from 'zustand'
import { IPC_CHANNELS, IPC_EVENTS, type SourceJobProgress } from '@shared/ipc/channels'
import { useAppStore } from './appStore'

export interface SourceJob extends SourceJobProgress {
  logs: Array<{ idx: number; file: string; time: string }>
  requesting?: boolean
}

export function isActive(job: SourceJobProgress) {
  return job.status === 'running' || job.status === 'cancelling'
}

export function isCancelling(job: SourceJob) {
  return job.requesting || job.status === 'cancelling'
}

// "current" is the file in progress, including while processing the last file.
export function jobPercent(job: SourceJobProgress) {
  if (job.status === 'done') return 100
  return job.total > 0 ? Math.max(0, Math.min(99, Math.floor((job.current - 1) / job.total * 100))) : 0
}

interface Jobs {
  jobs: SourceJob[]
  /** 本地 0-Token 静默扫描：事件照收，但不进右下角任务队列（仅供卡片状态行/挂载弹窗使用）。 */
  silent: SourceJob[]
  panelId: string
  update: (event: SourceJobProgress) => void
  cancel: (jobId: string) => Promise<void>
  dismiss: (jobId: string) => void
  showPanel: (jobId: string) => void
}

export const useSourceJobs = create<Jobs>((set, get) => ({
  jobs: [],
  silent: [],
  panelId: '',
  update(event) {
    // Silent scans (local zero-token catalog) stay out of the visible queue:
    // keep only live ones plus a few terminal records for modal/status display.
    if (event.silent) {
      set(({ silent }) => {
        const previous = silent.find(j => j.jobId === event.jobId)
        if (previous && !isActive(previous)) return {}
        const rest = silent.filter(j => j.jobId !== event.jobId)
        return { silent: [{ ...event, logs: [] }, ...rest.filter(isActive), ...rest.filter(j => !isActive(j)).slice(0, 3)].slice(0, 8) }
      })
      return
    }
    set(({ jobs, panelId }) => {
      const previous = jobs.find(j => j.jobId === event.jobId)
      if (previous && !isActive(previous)) return {}
      let logs = previous?.logs || []
      if (event.file && event.file !== logs.at(-1)?.file) {
        logs = [...logs.slice(-39), {
          idx: event.current,
          file: event.file,
          time: new Date().toLocaleTimeString('zh-CN', { hour12: false })
        }]
      }
      const next = { ...event, logs, requesting: previous?.requesting && isActive(event) }
      const all = previous ? jobs.map(j => j === previous ? next : j) : [next, ...jobs]
      // Retain live jobs independently, plus a small recent history. A new scan
      // replaces the old notification for the same source, never a parallel scan.
      const live = all.filter(isActive)
      const recent = all.filter(j => !isActive(j) &&
        !(j.jobType === 'folder_preview' && j.status === 'done') &&
        !live.some(a => a.sourceId === j.sourceId && a.jobType === j.jobType))
        .slice(0, 4)
      const visible = [...live, ...recent]
      return { jobs: visible, panelId: visible.some(j => j.jobId === panelId) ? panelId : '' }
    })
  },
  async cancel(jobId) {
    const job = [...get().jobs, ...get().silent].find(j => j.jobId === jobId)
    if (!job || !isActive(job) || isCancelling(job)) return
    const pending = (requesting: boolean) => set(state => ({
      jobs: state.jobs.map(j => j.jobId === jobId && isActive(j) ? { ...j, requesting } : j),
      silent: state.silent.map(j => j.jobId === jobId && isActive(j) ? { ...j, requesting } : j)
    }))
    pending(true)
    const app = useAppStore.getState()
    const res = await app.invoke<{ accepted: boolean }>(IPC_CHANNELS.SOURCE_CANCEL_JOB, { jobId })
    // Acknowledgement only means the request arrived. Wait for the worker's
    // terminal event even when the last file was already being processed.
    if (!res?.accepted) {
      pending(false)
      if (res) app.toast('任务已结束或正在收尾，请查看最终处理结果')
    }
  },
  dismiss(jobId) {
    set(({ jobs, panelId }) => ({
      jobs: jobs.filter(j => j.jobId !== jobId || isActive(j)),
      panelId: jobId === panelId ? '' : panelId
    }))
  },
  showPanel: panelId => set({ panelId })
}))

export const useRunningJob = (sourceId?: string) =>
  useSourceJobs(s => s.jobs.find(j => isActive(j) && j.sourceId === sourceId) ||
    s.silent.find(j => isActive(j) && j.sourceId === sourceId))

export function observeSourceJobs(onFinish: (job: SourceJobProgress, restored: boolean) => void) {
  // Subscribe before requesting the snapshot. A slow snapshot must never
  // overwrite newer progress or bring a cancelled job back after a reload.
  const touched = new Set<string>()
  const restored = new Set<string>()
  let loading = true
  let disposed = false
  const off = window.zhixu.on(IPC_EVENTS.JOB_PROGRESS, payload => {
    const job = payload as SourceJobProgress
    if (loading) touched.add(job.jobId)
    useSourceJobs.getState().update(job)
    if (!isActive(job)) onFinish(job, restored.delete(job.jobId) || loading)
  })
  void useAppStore.getState().invoke<SourceJobProgress[]>(IPC_CHANNELS.SOURCE_ACTIVE_JOBS)
    .then(snapshot => {
      if (disposed) return
      for (const job of snapshot || []) {
        if (!isActive(job)) continue
        restored.add(job.jobId)
        if (!touched.has(job.jobId)) useSourceJobs.getState().update(job)
      }
      loading = false
      touched.clear()
    })
  return () => { disposed = true; off() }
}

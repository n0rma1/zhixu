import { Loader2, Square } from 'lucide-react'
import { isActive, isCancelling, useRunningJob, useSourceJobs, type SourceJob } from '../stores/sourceJobs'

export function CancelJobButton({ job }: { job?: SourceJob }) {
  if (!job || !isActive(job)) return null
  const pending = isCancelling(job)
  const label = job.jobType === 'card_extract' ? '取消提炼' : job.jobType === 'folder_preview' ? '取消预览' : '取消扫描'
  return <button type="button" className="btn danger sm" disabled={pending}
    title={pending ? '正在等待任务停止' : label + ' · ' + job.name + '，已保存的结果将保留'}
    onClick={() => void useSourceJobs.getState().cancel(job.jobId)}>
    {pending ? <Loader2 className="spin" size={12} /> : <Square size={11} />}
    {pending ? '取消中…' : label}
  </button>
}

export function SourceActions({ sourceId, children }: {
  sourceId: string
  children: (running: boolean) => React.ReactNode
}) {
  const job = useRunningJob(sourceId)
  return <div className="row wrap gap6">
    {children(!!job)}
    <CancelJobButton job={job} />
  </div>
}

import React, { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderSearch,
  Loader2,
  PauseCircle,
  Sparkles,
  X
} from 'lucide-react'
import { CancelJobButton } from './CancelJobButton'
import { isActive, isCancelling, jobPercent, useSourceJobs, type SourceJob } from '../stores/sourceJobs'
import { useAppStore } from '../stores/appStore'
import { useArchive } from '../stores/archive'
import { useDocClassification, processedDocs } from '../stores/docClassification'
import { useOrganization } from '../stores/organization'
import { usePersonalExtraction } from '../stores/personalExtraction'

export const JobProgressWidget: React.FC = () => (
  <div className="job-widget-wrap">
    <SourceQueue />
    <PersonalExtractionPill />
    <OrganizationPill />
    <ClassificationPill />
  </div>
)

const labels = {
  card_extract: '知识提炼',
  folder_scan: '目录扫描',
  folder_preview: '目录预览',
  archive_scan: '整理与提炼'
}
const states = {
  running: '处理中', cancelling: '取消中', cancelled: '已取消',
  failed: '失败', paused: '已暂停', done: '已完成'
}

function progressText(job: SourceJob) {
  if (isCancelling(job)) return '取消中'
  if (job.status !== 'running') return states[job.status]
  return job.total ? `第 ${job.current}/${job.total} 份` : '准备中'
}

function SourceQueue() {
  const { jobs, panelId, showPanel, dismiss } = useSourceJobs()
  const { sourceId, busy, report, open, run, error, action } = useArchive()
  const { modal, sources } = useAppStore()
  const expanded = jobs.find(j => j.jobId === panelId)
  const archive = jobs.find(j => j.jobType === 'archive_scan' && j.sourceId === sourceId)
  const source = sources.find(s => s.id === sourceId)
  const archiveLabel = action === 'cancel' ? '取消中' : archive && isActive(archive) ? progressText(archive)
    : busy ? '处理中' : error ? '待重试' : report?.paused ? '已暂停'
    : archive?.status === 'cancelled' ? '已取消' : '查看结果'
  return <>
    {expanded && <JobPanel job={expanded} />}
    {source && modal.type !== 'archive' && <div className="job-pill with-actions">
      <button title={archive?.file} onClick={() => open(sourceId)}>
        {busy || archive && isActive(archive) ? <Loader2 className="spin" size={14}/> : <FolderSearch size={14}/>}
        整理与提炼 · <span className="ellipsis">{source.name}</span> · {archiveLabel}<ChevronUp size={14}/>
      </button>
      <CancelJobButton job={archive} />
      {!busy && report?.paused && (!archive || !isActive(archive)) &&
        <button className="btn danger sm" onClick={() => void run(sourceId, { action: 'cancel' })}>取消扫描</button>}
    </div>}
    {jobs.map(job => {
      const isArchive = job.jobType === 'archive_scan'
      if (isArchive && job.sourceId === sourceId && source) return null
      const Icon = job.status === 'done' ? CheckCircle2 : job.status === 'failed' ? AlertCircle :
        job.status === 'paused' ? PauseCircle : job.jobType === 'card_extract' ? Sparkles : FolderSearch
      return <div className={'job-pill with-actions' + (job.status === 'done' ? ' done' : '')} key={job.jobId}>
        <button type="button" title={job.name + ' · ' + (job.file || '查看进度')}
          onClick={() => isArchive ? open(job.sourceId) : showPanel(panelId === job.jobId ? '' : job.jobId)}>
          <Icon size={14} />
          {labels[job.jobType]} · <span className="ellipsis">{job.name}</span> · {progressText(job)}
          {isActive(job) && job.total > 0 && <span className="job-pill-bar">
            <i style={{ width: jobPercent(job) + '%' }} />
          </span>}
          {panelId === job.jobId ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
        {isActive(job) ? <CancelJobButton job={job} /> :
          <button className="job-pill-close" onClick={() => dismiss(job.jobId)} aria-label="关闭结果提示"><X size={12} /></button>}
      </div>
    })}
  </>
}

function OrganizationPill() {
  const job = useOrganization((s) => s.job)
  const { modal, setModal } = useAppStore()
  if (!job || modal.type === 'organize') return null
  const status = { ready: '待开始', running: '整理中', failed: '待重试', done: '待确认' }[job.status]
  return <button className="job-pill" onClick={() => setModal({ type: 'organize' })}>
    {job.status === 'running' ? <Loader2 className="spin" size={14}/> : <Sparkles size={14}/>}
    AI 智能整理 · {job.completed}/{job.batches.length} 批 · {status}<ChevronUp size={14}/>
  </button>
}

function ClassificationPill() {
  const job = useDocClassification((s) => s.job)
  const { modal, setModal } = useAppStore()
  if (!job || modal.type === 'docClassify') return null
  const running = job.status === 'running'
  const doneBatches = job.attempts.filter((a) => a.status === 'done').length
  const percent = job.attempts.length ? Math.floor((doneBatches / job.attempts.length) * 100) : 0
  const status = {
    ready: '待开始',
    running: `第 ${doneBatches + 1}/${job.batches.length} 批`,
    cancelled: '已暂停',
    failed: `${job.attempts.filter((a) => a.status === 'failed').length} 批失败`,
    done: '待确认'
  }[job.status]
  return (
    <button type="button" className="job-pill" onClick={() => setModal({ type: 'docClassify' })}
      title={`已处理 ${processedDocs(job.attempts)}/${job.totalDocs} 篇 · 点击展开进度明细`}>
      {running ? <Loader2 className="spin" size={14}/> : <Sparkles size={14}/>}
      <span aria-live="polite">AI 重新分类 · {processedDocs(job.attempts)}/{job.totalDocs} 篇 · {status}</span>
      {(running || job.status === 'done') && <span className="job-pill-bar">
        <i style={{ width: percent + '%' }} />
      </span>}
      <ChevronUp size={14}/>
    </button>
  )
}

function PersonalExtractionPill() {
  const job = usePersonalExtraction((state) => state.job)
  const { modal, setModal } = useAppStore()
  if (!job || modal.type === 'extractPersonal') return null

  const { completed, batches, status, items } = job
  const done = status === 'done'
  const progress = `${completed}/${batches.length} 批`
  const labels = {
    ready: '待开始',
    running: `第 ${completed + 1}/${batches.length} 批`,
    pausing: '即将暂停',
    paused: `已暂停 · ${progress}`,
    failed: `第 ${completed + 1} 批失败，待重试`,
    done: items.length ? `${items.length} 条待确认` : '完成，无新增'
  }
  const Icon = {
    ready: Sparkles,
    running: Loader2,
    pausing: Loader2,
    paused: PauseCircle,
    failed: AlertCircle,
    done: CheckCircle2
  }[status]

  return (
    <button
      type="button"
      className={`job-pill ${done ? 'done' : ''}`}
      onClick={() => setModal({ type: 'extractPersonal' })}
      title={`已处理 ${progress}，提炼 ${items.length} 条。点击展开抽取任务`}
    >
      <Icon size={14} className={Icon === Loader2 ? 'spin' : undefined} />
      <span aria-live="polite">AI 抽取个人知识 · {labels[status]}</span>
      <span className="job-pill-bar">
        <i style={{ width: `${(completed / batches.length) * 100}%` }} />
      </span>
      <ChevronUp size={13} />
    </button>
  )
}

function JobPanel({ job }: { job: SourceJob }) {
  const { sources, conflicts, setModal, setPage, setKbTab } = useAppStore()
  const { showPanel, dismiss } = useSourceJobs()
  const [, setTick] = useState(0)
  const running = isActive(job)
  const isDone = job.status === 'done'
  const pct = jobPercent(job)

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  return (
    <section className="job-panel">
      <div className="job-panel-head">
        <div className="row gap8" style={{ minWidth: 0 }}>
          {running ? <Loader2 size={15} className="spin" /> : isDone ?
            <CheckCircle2 size={15} style={{ color: 'var(--green-text)' }} /> : <AlertCircle size={15} />}
          <div className="col" style={{ minWidth: 0 }}>
            <strong className="ellipsis" title={job.name} style={{ fontSize: 13 }}>
              {labels[job.jobType]} · {job.name}
            </strong>
            <span className="subtle">
              {progressText(job)}
              {running && ` · 已耗时 ${Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000))}s`}
              {job.status === 'cancelled' && job.sourceId && ' · 已保存的结果将保留'}
            </span>
          </div>
        </div>
        <div className="row gap4">
          <button type="button" className="btn ghost xs" onClick={() => showPanel('')}>
            <ChevronDown size={14} /> 收起
          </button>
          {!running && <button type="button" className="btn ghost xs"
            onClick={() => dismiss(job.jobId)} title="关闭提示"><X size={14} /></button>}
        </div>
      </div>
      <div className="job-panel-body stack gap10">
        {job.total > 0 && <div className="progress" style={{ height: 7 }}>
          <i style={{ width: pct + '%', background: isDone ? 'var(--green)' : 'var(--brand)' }} />
        </div>}
        <div className="mono subtle ellipsis" title={job.file}>
          {running ? '当前处理' : '最后处理'}　{job.file || '正在统计文件'}
        </div>
        {!!job.logs.length && <div className="sub-panel" style={{ maxHeight: 170, overflowY: 'auto', gap: 4 }}>
          <span className="subtle" style={{ fontWeight: 600 }}>最近 {job.logs.length} 条处理记录</span>
          {[...job.logs].reverse().map((l, i) => (
            <div key={i} className="between gap6" style={{ fontSize: 11.5 }}>
              <span className="mono ellipsis flex1" title={l.file}>
                {l.idx > 0 && `[${l.idx}/${job.total}] `}{l.file}
              </span>
              <span className="mono subtle" style={{ flexShrink: 0 }}>{l.time}</span>
            </div>
          ))}
        </div>}
        <div className="row wrap gap6" style={{ justifyContent: 'flex-end' }}>
          <CancelJobButton job={job} />
          {sources.some(s => s.id === job.sourceId) && (
            <button type="button" className="btn soft sm"
              onClick={() => {
                showPanel('')
                setModal({ type: 'curateSource', sourceId: job.sourceId })
              }}>打开整理与提炼</button>
          )}
          {job.jobType === 'card_extract' && <button type="button" className="btn solid sm"
            onClick={() => {
              showPanel('')
              setPage('kb')
              setKbTab(conflicts.length > 0 ? 'review' : 'cards')
            }}>
            {conflicts.length > 0 ? `处理知识冲突 (${conflicts.length})` : '查看已归纳知识'}
          </button>}
        </div>
      </div>
    </section>
  )
}

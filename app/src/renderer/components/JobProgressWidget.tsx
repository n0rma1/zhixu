import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderSearch,
  Loader2,
  Sparkles,
  X
} from 'lucide-react'
import { useAppStore } from '../stores/appStore'

export const JobProgressWidget: React.FC = () => {
  const { activeJob, sources, conflicts, toggleJobPanel, dismissJob, setModal, setPage, setKbTab } =
    useAppStore()
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') return
    const timer = window.setInterval(() => setTick((t) => t + 1), 1000)
    return () => window.clearInterval(timer)
  }, [activeJob?.status])

  if (!activeJob) return null

  const source = sources.find((s) => s.id === activeJob.sourceId)
  const isCurate = activeJob.jobType === 'card_extract'
  const isDone = activeJob.status === 'done'
  const pct =
    activeJob.total > 0 ? Math.min(100, Math.round((activeJob.current / activeJob.total) * 100)) : 0
  const elapsedSec = Math.max(0, Math.floor((Date.now() - activeJob.startedAt) / 1000))
  const jobLabel = isCurate ? 'AI 知识整理提炼' : '目录分级编目'

  return (
    <div className="job-widget-wrap">
      {activeJob.panelOpen && (
        <section className="job-panel">
          <div className="job-panel-head">
            <div className="row gap8">
              {isDone ? (
                <CheckCircle2 size={15} style={{ color: 'var(--green-text)' }} />
              ) : (
                <Loader2 size={15} className="spin" style={{ color: 'var(--brand-text)' }} />
              )}
              <div className="col">
                <strong style={{ fontSize: 13 }}>
                  {jobLabel} · {source?.name || '本地目录'}
                </strong>
                <span className="subtle">
                  {isDone
                    ? `已完成全部 ${activeJob.total} 份文件处理`
                    : `后台运行中 · 已耗时 ${elapsedSec}s`}
                </span>
              </div>
            </div>
            <div className="row gap4">
              <button
                type="button"
                className="btn ghost xs"
                onClick={() => toggleJobPanel(false)}
                title="收起为右下角胶囊"
              >
                <ChevronDown size={14} /> 收起
              </button>
              {isDone && (
                <button
                  type="button"
                  className="btn ghost xs"
                  onClick={dismissJob}
                  title="关闭提示"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="job-panel-body stack gap10">
            <div className="stack gap6">
              <div className="between" style={{ fontSize: 12 }}>
                <span className="muted">
                  进度：<strong>{activeJob.current}</strong> / {activeJob.total} 份
                </span>
                <strong className="mono" style={{ color: 'var(--brand-text)' }}>
                  {pct}%
                </strong>
              </div>
              <div className="progress" style={{ height: 7 }}>
                <i
                  style={{
                    width: `${pct}%`,
                    background: isDone ? 'var(--green)' : 'var(--brand)'
                  }}
                />
              </div>
              <div className="mono subtle ellipsis" title={activeJob.file}>
                {isDone ? '最后处理：' : '当前处理：'}
                {activeJob.file}
              </div>
            </div>

            <div className="sub-panel" style={{ maxHeight: 170, overflowY: 'auto', gap: 4 }}>
              <span className="subtle" style={{ fontWeight: 600 }}>
                实时处理日志（最近 {activeJob.logs.length} 条）：
              </span>
              {[...activeJob.logs].reverse().map((l) => (
                <div key={`${l.idx}_${l.file}`} className="between gap6" style={{ fontSize: 11.5 }}>
                  <span className="mono ellipsis flex1" title={l.file}>
                    [{l.idx}/{activeJob.total}] {l.file}
                  </span>
                  <span className="mono subtle" style={{ flexShrink: 0 }}>
                    {l.time}
                  </span>
                </div>
              ))}
            </div>

            <div className="row wrap gap6" style={{ justifyContent: 'flex-end' }}>
              {activeJob.sourceId && (
                <button
                  type="button"
                  className="btn soft sm"
                  onClick={() => {
                    toggleJobPanel(false)
                    setModal({ type: 'curateSource', sourceId: activeJob.sourceId })
                  }}
                >
                  <Sparkles size={13} /> 打开整理与提炼工作流
                </button>
              )}
              <button
                type="button"
                className="btn solid sm"
                onClick={() => {
                  toggleJobPanel(false)
                  setPage('kb')
                  setKbTab(conflicts.length > 0 ? 'review' : 'cards')
                }}
              >
                {conflicts.length > 0 ? `处理知识冲突 (${conflicts.length})` : '查看已归纳知识'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Always-accessible Clickable Bottom-Right Pill */}
      <button
        type="button"
        className={`job-pill ${isDone ? 'done' : ''}`}
        onClick={() => toggleJobPanel()}
        title="点击展开查看后台整理/编目实时进度"
      >
        {isDone ? (
          <CheckCircle2 size={14} style={{ color: 'var(--green-text)', flexShrink: 0 }} />
        ) : isCurate ? (
          <Sparkles size={14} style={{ color: 'var(--brand-text)', flexShrink: 0 }} />
        ) : (
          <FolderSearch size={14} style={{ color: 'var(--brand-text)', flexShrink: 0 }} />
        )}
        <span className="ellipsis" style={{ maxWidth: 230 }}>
          {isDone
            ? `${jobLabel}完成 (${activeJob.total}/${activeJob.total})`
            : `${jobLabel} ${activeJob.current}/${activeJob.total} (${pct}%)`}
        </span>
        <span className="job-pill-bar">
          <i style={{ width: `${pct}%` }} />
        </span>
        {activeJob.panelOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        {isDone && (
          <span
            className="job-pill-close"
            onClick={(e) => {
              e.stopPropagation()
              dismissJob()
            }}
            title="关闭"
          >
            <X size={12} />
          </span>
        )}
      </button>
    </div>
  )
}

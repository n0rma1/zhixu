import { useEffect, useState } from 'react'
import { ChevronDown, Loader2, Sparkles } from 'lucide-react'
import { DOC_CATEGORIES } from '@shared/doc-categories'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { useAppStore } from '../stores/appStore'
import {
  CLASSIFY_STAGE_LABEL,
  processedDocs,
  useDocClassification,
  type ClassifyBatchCaller,
  type ClassifyBatchResult
} from '../stores/docClassification'

export function DocClassifyModal() {
  const { closeModal, bootstrap, toast } = useAppStore()
  const { job, run, cancel, edit, toggleAll, dismiss } = useDocClassification()
  const [saving, setSaving] = useState(false)
  const [now, setNow] = useState(Date.now())

  const caller: ClassifyBatchCaller = async (ids, batchIndex) => {
    // Raw invoke so the worker's failure message lands in the batch log
    // instead of a generic toast; throwing lets the store record the reason
    // and keep going with the remaining batches.
    const res = await window.zhixu
      .invoke<ClassifyBatchResult>(
        IPC_CHANNELS.KB_CLASSIFY_DOCS_BATCH,
        { ids, batchIndex }
      )
      .catch(() => {
        throw new Error('与分类服务通信失败，请重试本批')
      })
    if (!res.ok) throw new Error(res.message || '模型分类调用失败')
    return res.data
  }

  useEffect(() => {
    // Debounce the development StrictMode remount before starting a model call.
    const timer = setTimeout(() => {
      void run(caller)
    }, 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Elapsed-time ticker while the job is running.
  useEffect(() => {
    if (job?.status !== 'running') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [job?.status])

  if (!job) return null
  const { attempts, rows, status, providerName, startedAt, totalDocs, batches } = job
  const doneBatches = attempts.filter((a) => a.status === 'done').length
  const failedAttempts = attempts.filter((a) => a.status === 'failed')
  const running = status === 'running'
  const processed = processedDocs(attempts)
  const changedCount = rows.filter((r) => r.newCategory !== r.oldCategory).length
  const selected = rows.filter((r) => r.selected)
  const percent = attempts.length ? Math.floor((doneBatches / attempts.length) * 100) : 0
  const elapsedSec = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0
  const currentAttempt = running ? attempts.find((a) => a.status === 'running') : undefined
  const finish = () => {
    dismiss()
    if (useAppStore.getState().modal.type === 'docClassify') closeModal()
  }
  const doApply = async () => {
    if (!job) return
    setSaving(true)
    // Apply confirmed rows directly (same contract as the store did before):
    // edited categories stick as `manual` and are never re-proposed later.
    const items = job.rows
      .filter((r) => r.selected && r.newCategory)
      .map((r) => ({ id: r.id, category: r.newCategory, method: r.edited ? ('manual' as const) : ('ai' as const) }))
    if (!items.length) {
      setSaving(false)
      toast('未选择任何分类建议')
      return
    }
    const res = await useAppStore.getState().invoke<{ updated: number }>(
      IPC_CHANNELS.KB_CLASSIFY_DOCS_APPLY, { items }
    )
    if (res) {
      await bootstrap()
      dismiss()
      if (useAppStore.getState().modal.type === 'docClassify') closeModal()
      toast(`已更新 ${res.updated} 个文档的分类`)
    } else {
      setSaving(false)
    }
  }
  const runLabel = status === 'ready' ? '开始分类' : status === 'cancelled' ? '继续分类' : '重试失败批次'
  const stageText = currentAttempt?.stage ? CLASSIFY_STAGE_LABEL[currentAttempt.stage] : ''
  return (
    // 点击弹窗外区域 = 缩起至右下角任务队列（任务与预览保留，可从队列胶囊恢复）。
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal()
      }}
    >
      <div className="modal-box xl" role="dialog" aria-label="AI 重新分类">
        <div className="m-head">
          <h2>AI 重新分类 · {totalDocs} 个文档</h2>
          <button
            className="btn ghost sm"
            onClick={closeModal}
            disabled={saving}
            title="收起到右下角任务队列，分类继续进行"
          >
            <ChevronDown size={14} /> 收起
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice blue">
            调用模型按文档正文与文件名重新归类，覆盖规则引擎的误判（如设计规范、产品分享、操作手册）。每批独立调用与超时兜底，单批失败不阻塞后续批次；手动改过分类的文档不会出现在此列表。
          </div>

          {/* 顶部进度条与核心指标 */}
          <div className="stack gap6">
            <div className="progress" style={{ height: 7 }}>
              <i
                style={{
                  width: `${percent}%`,
                  background: status === 'done' ? 'var(--green)' : 'var(--brand)'
                }}
              />
            </div>
            <div className="classify-metrics">
              <strong>
                已处理 {processed} / {totalDocs} 篇（第 {Math.min(doneBatches + (running ? 1 : 0), attempts.length)} / {attempts.length} 批）
              </strong>
              <span className="subtle">已耗时 {elapsedSec}s</span>
              <span className="subtle">
                已识别变更 <strong style={{ color: 'var(--brand-text)' }}>{changedCount}</strong> 篇
              </span>
              <span className="pill cyan">引擎：{providerName || '待解析'}</span>
              {!!failedAttempts.length && <span className="pill amber">{failedAttempts.length} 批失败</span>}
            </div>
          </div>

          {/* 当前实时动态：批次 + 代表文档 + 阶段 */}
          {running && currentAttempt && (
            <div className="classify-live">
              <Loader2 className="spin" size={14} />
              <span className="ellipsis" style={{ minWidth: 0 }} title={currentAttempt.docNames.join('、')}>
                正在分析第 {currentAttempt.index + 1}/{attempts.length} 批：
                {currentAttempt.docNames.slice(0, 2).join('、')}
                {currentAttempt.docNames.length > 2 ? ` 等 ${currentAttempt.docIds.length} 篇` : ''}
                {stageText && ` · ${stageText}…`}
              </span>
            </div>
          )}
          {!running && status === 'cancelled' && (
            <div className="notice amber">
              已取消：未跑完的批次已暂停，已有预览保留。点击「继续分类」从未完成的批次接着跑。
            </div>
          )}
          {!!failedAttempts.length && (
            <div className="notice amber">
              {failedAttempts.length === attempts.length
                ? '全部批次均失败，可检查模型配置后点击「重试失败批次」。'
                : '以下批次失败，其余批次已照常完成。可点击「重试失败批次」补跑。'}
            </div>
          )}

          {/* 批次明细日志 */}
          <div className="sub-panel" style={{ gap: 4 }}>
            <span className="subtle" style={{ fontWeight: 600 }}>批次进展明细</span>
            <div className="classify-batchlog">
              {attempts.map((a) => (
                <div className="classify-batchlog-row" key={a.index}>
                  <span className="mono">第 {a.index + 1} 批</span>
                  {a.status === 'pending' && <span className="subtle">等待处理 · {a.docIds.length} 篇</span>}
                  {a.status === 'running' && (
                    <span className="subtle">
                      进行中 · {a.docIds.length} 篇 · {a.stage ? CLASSIFY_STAGE_LABEL[a.stage] : '准备文档上下文'}…
                    </span>
                  )}
                  {a.status === 'done' && (
                    <>
                      <span className="subtle">
                        处理 {a.docIds.length} 篇 · 发现 {a.changes} 项变更 · 耗时 {Math.round((a.durationMs || 0) / 100) / 10}s
                      </span>
                    </>
                  )}
                  {a.status === 'failed' && (
                    <span className="ellipsis" style={{ color: 'var(--amber-text)' }} title={a.error}>
                      失败：{a.error || '未知原因'}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="between">
            <strong>
              已选 {selected.length} 个
            </strong>
            {!!rows.length && (
              <button className="btn ghost xs" onClick={() => toggleAll(selected.length !== rows.length)}>
                {selected.length === rows.length ? '取消全选' : '全选'}
              </button>
            )}
          </div>
          {!rows.length && !running && !failedAttempts.length && (
            <div className="notice">本批文档等待模型分类…</div>
          )}
          {rows.map((r) => (
            <div className="doc-classify-row" key={r.id}>
              <input
                type="checkbox"
                checked={r.selected}
                onChange={(e) => edit(r.id, { selected: e.target.checked })}
              />
              <span className="mono ellipsis" title={r.relPath}>
                {r.relPath}
              </span>
              <span className="pill">{r.oldCategory}</span>
              <span className="subtle">→</span>
              <select
                value={r.newCategory}
                onChange={(e) => edit(r.id, { newCategory: e.target.value })}
                aria-label="新分类"
              >
                {DOC_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span className="subtle ellipsis" title={r.reason}>
                {r.reason}
              </span>
            </div>
          ))}
        </div>
        <div className="m-foot">
          <button className="btn" disabled={saving} onClick={running ? cancel : finish}>
            {running ? '取消分类' : status === 'cancelled' ? '关闭' : '关闭'}
          </button>
          {!running && status !== 'done' && (
            <button className="btn solid" disabled={saving} onClick={() => void run(caller)}>
              <Sparkles size={14} /> {runLabel}
            </button>
          )}
          {!!rows.length && (
            <button
              className="btn solid"
              disabled={running || saving || !selected.length}
              onClick={doApply}
            >
              应用所选分类（{selected.length}）
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

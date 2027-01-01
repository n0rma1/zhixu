import { useEffect, useState } from 'react'
import { Loader2, Sparkles, Trash2, X } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { PlanExtractionPreview, PlanPriority, PlanStatus, PlanTaskDraft } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const PRIORITIES: PlanPriority[] = ['P0 紧急', 'P1 高', 'P2 中', 'P3 低']
const STATUSES: PlanStatus[] = ['未开始', '进行中', '有风险', '已阻塞', '已完成']

export function PlanExtractModal() {
  const { modal, projects, closeModal, invoke, bootstrap, toast } = useAppStore()
  if (modal.type !== 'planExtract') return null
  const rawFileId = modal.rawFileId

  const [preview, setPreview] = useState<PlanExtractionPreview | null>(null)
  const [drafts, setDrafts] = useState<PlanTaskDraft[]>([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [projectId, setProjectId] = useState('')

  const load = async () => {
    setLoading(true)
    const data = await invoke<PlanExtractionPreview>(IPC_CHANNELS.PLAN_EXTRACT_PREVIEW, { rawFileId })
    if (data) {
      setPreview(data)
      setDrafts(data.tasks)
      setProjectId(data.suggestedProjectId || projects[0]?.id || '')
    }
    setLoading(false)
  }

  useEffect(() => {
    // Debounce the development StrictMode remount before starting a model call.
    const timer = setTimeout(() => {
      void load()
    }, 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawFileId])

  const patch = (idx: number, p: Partial<PlanTaskDraft>) => {
    setDrafts((rows) => rows.map((r, i) => (i === idx ? { ...r, ...p } : r)))
  }
  const removeRow = (idx: number) => {
    setDrafts((rows) => rows.filter((_, i) => i !== idx))
  }

  const doImport = async () => {
    const tasks = drafts.filter((t) => t.name.trim())
    if (!projectId) return toast('请选择归属项目')
    if (!tasks.length) return toast('没有可导入的任务行')
    setImporting(true)
    const res = await invoke<{ created: number; skipped: number }>(IPC_CHANNELS.PLAN_IMPORT_TASKS, {
      projectId,
      tasks,
      sourceRelPath: preview?.file.relPath || ''
    })
    if (res) {
      await bootstrap()
      closeModal()
      toast(
        res.skipped > 0
          ? `已导入 ${res.created} 条计划任务，跳过 ${res.skipped} 条无效行`
          : `已导入 ${res.created} 条计划任务`
      )
    } else {
      setImporting(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-box xl" role="dialog" aria-label="提取计划任务">
        <div className="m-head">
          <h2>提取计划任务{preview?.sheetName ? ` · ${preview.sheetName}` : ''}</h2>
          <button className="btn ghost sm" onClick={closeModal} disabled={importing}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          {loading && (
            <div className="row gap6 subtle" style={{ padding: 24, justifyContent: 'center' }}>
              <Loader2 size={15} className="spin" /> 正在调用模型解析计划表格…
            </div>
          )}
          {!loading && !preview && (
            <>
              <div className="notice amber">未能解析该文档的计划任务（需要已配置模型提供方）。请重试或手动录入。</div>
              <button className="btn soft sm" onClick={load} disabled={loading}>
                <Sparkles size={14} /> 重试解析
              </button>
            </>
          )}
          {preview && (
            <>
              <div className="notice blue">
                来源文件 · <span className="mono">{preview.file.relPath}</span>
                {preview.warnings.length > 0 && (
                  <div className="col gap4" style={{ marginTop: 6, color: 'var(--amber-text)' }}>
                    {preview.warnings.map((w, i) => (
                      <span key={i}>⚠ {w}</span>
                    ))}
                  </div>
                )}
              </div>
              <label className="field">
                <span>归属项目 *</span>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  {projects.length === 0 && <option value="">（暂无项目，请先创建）</option>}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="between">
                <strong>识别到 {drafts.length} 条任务 · 可直接编辑后导入</strong>
              </div>
              <div className="plan-extract-table-wrap">
                <table className="plan-extract-table">
                  <thead>
                    <tr>
                      <th>任务名称</th>
                      <th>优先级</th>
                      <th>状态</th>
                      <th>负责人</th>
                      <th>开始</th>
                      <th>结束</th>
                      <th>%</th>
                      <th>◆</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {drafts.map((t, i) => (
                      <tr key={i}>
                        <td>
                          <input
                            type="text"
                            value={t.name}
                            onChange={(e) => patch(i, { name: e.target.value })}
                          />
                        </td>
                        <td>
                          <select
                            value={t.priority}
                            onChange={(e) => patch(i, { priority: e.target.value as PlanPriority })}
                          >
                            {PRIORITIES.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            value={t.status}
                            onChange={(e) => patch(i, { status: e.target.value as PlanStatus })}
                          >
                            {STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="text"
                            value={t.role}
                            onChange={(e) => patch(i, { role: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="date"
                            value={t.startDate}
                            onChange={(e) => patch(i, { startDate: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="date"
                            value={t.endDate}
                            onChange={(e) => patch(i, { endDate: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={t.pct}
                            onChange={(e) => patch(i, { pct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                          />
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            checked={t.isMilestone}
                            onChange={(e) => patch(i, { isMilestone: e.target.checked })}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn ghost xs"
                            title="删除该行"
                            onClick={() => removeRow(i)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
        <div className="m-foot">
          <button className="btn" disabled={importing} onClick={closeModal}>
            取消
          </button>
          <button
            className="btn solid"
            disabled={loading || importing || !drafts.length}
            onClick={doImport}
          >
            {importing && <Loader2 className="spin" size={14} />}
            导入 {drafts.filter((t) => t.name.trim()).length} 条到项目计划
          </button>
        </div>
      </div>
    </div>
  )
}

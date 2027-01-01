import { useEffect, useState } from 'react'
import { ChevronDown, Loader2, Sparkles } from 'lucide-react'
import { DOC_CATEGORIES } from '@shared/doc-categories'
import { useAppStore } from '../stores/appStore'
import { useDocClassification } from '../stores/docClassification'

export function DocClassifyModal() {
  const { closeModal, bootstrap, toast } = useAppStore()
  const { job, run, edit, toggleAll, apply, dismiss } = useDocClassification()
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    // Debounce the development StrictMode remount before starting a model call.
    const timer = setTimeout(() => {
      void run()
    }, 0)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!job) return null
  const { batches, completed, rows, status } = job
  const selected = rows.filter((r) => r.selected)
  const finish = () => {
    dismiss()
    if (useAppStore.getState().modal.type === 'docClassify') closeModal()
  }
  const doApply = async () => {
    setSaving(true)
    const updated = await apply()
    if (updated > 0) {
      await bootstrap()
      finish()
      toast(`已更新 ${updated} 个文档的分类`)
    } else {
      setSaving(false)
      toast('未选择任何分类建议')
    }
  }
  const busy = status === 'running'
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
          <h2>AI 重新分类 · {batches.flat().length} 个文档</h2>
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
            调用模型按文档正文与文件名重新归类，覆盖规则引擎的误判（如设计规范、产品分享、操作手册）。手动改过分类的文档不会出现在此列表。
          </div>
          <div className="between">
            <strong>
              已处理 {completed} / {batches.length} 批 · 已选 {selected.length} 个
            </strong>
            {!!rows.length && (
              <button className="btn ghost xs" onClick={() => toggleAll(selected.length !== rows.length)}>
                {selected.length === rows.length ? '取消全选' : '全选'}
              </button>
            )}
          </div>
          {status === 'failed' && (
            <div className="notice amber">
              本批未完成，之前的预览仍然保留。可重试本批或直接应用已有结果。
            </div>
          )}
          {!busy && !rows.length && status !== 'failed' && (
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
          <button className="btn" disabled={saving} onClick={finish}>
            {busy ? '取消分类' : '取消'}
          </button>
          {status !== 'done' && (
            <button className="btn solid" disabled={busy || saving} onClick={run}>
              {busy ? <Loader2 className="spin" size={14} /> : <Sparkles size={14} />}
              {busy ? '正在分类…' : status === 'failed' ? '重试本批' : '开始分类'}
            </button>
          )}
          {!!rows.length && (
            <button
              className="btn solid"
              disabled={busy || saving || !selected.length}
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

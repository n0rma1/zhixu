import { useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { ConflictRecord, ConflictStatus } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const labels: Record<ConflictStatus, string> = {
  open: '待裁决',
  resolved_keep_old: '保留旧版',
  resolved_replace: '新版替代',
  resolved_merge: 'AI 整合',
  resolved_coexist: '并存',
  resolved_todo: '转为待办'
}

export function ConflictHistory() {
  const { invoke, conflicts, cards } = useAppStore()
  const [visible, setVisible] = useState(false)
  const [records, setRecords] = useState<ConflictRecord[] | null>(null)

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    invoke<ConflictRecord[]>(IPC_CHANNELS.KB_LIST_CONFLICTS, { status: 'resolved' }).then((data) => {
      if (cancelled) return
      if (data) setRecords(data)
      else setVisible(false)
    })
    return () => { cancelled = true }
  }, [visible, conflicts, invoke])

  return (
    <div className="card card-pad stack gap10">
      <div className="between wrap gap8">
        <h3 className="row gap6" style={{ fontSize: 14.5 }}>
          <History size={15} /> 裁决记录{visible && records && `（${records.length}）`}
        </h3>
        <button className="btn sm" aria-expanded={visible} onClick={() => setVisible(!visible)}>
          {visible ? '收起记录' : '查看裁决记录'}
        </button>
      </div>
      {visible && !records && <span className="subtle">正在读取…</span>}
      {visible && records?.length === 0 && <span className="subtle">暂无裁决记录</span>}
      {visible && records?.map((record) => {
        const merged = record.status === 'resolved_merge'
          ? cards.find((c) => c.id === record.newCard?.supersededBy)
          : null
        return (
          <details key={record.id} className="sub-panel">
            <summary style={{ cursor: 'pointer' }}>
              <span className="pill blue">{labels[record.status]}</span>{' '}
              <strong>{record.businessObject}</strong>{' '}
              <span className="subtle">{record.resolvedAt && new Date(record.resolvedAt).toLocaleString('zh-CN')}</span>
            </summary>
            <div className="stack gap8" style={{ marginTop: 10 }}>
              <div className="grid2">
                {[record.oldCard, record.newCard].map((card, index) => (
                  <div key={index} className="notice stack gap4">
                    <strong>{index ? '候选新版' : '旧版'} · {card?.title}</strong>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{card?.content}</div>
                    <span className="subtle">{card?.originLabel}</span>
                  </div>
                ))}
              </div>
              {merged && <div className="notice blue"><strong>{merged.title}</strong><p>{merged.content}</p></div>}
              <span className="subtle">
                {record.aiAdvice.startsWith('新整理文档「')
                  ? '旧版检测仅依据标题相似和变更关键词提示可能冲突，未记录具体矛盾句。'
                  : record.aiAdvice}
              </span>
              {record.resolutionNote && <span>{record.resolutionNote}</span>}
            </div>
          </details>
        )
      })}
    </div>
  )
}

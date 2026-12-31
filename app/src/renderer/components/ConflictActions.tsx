import { useState } from 'react'
import { Check, Loader2, Sparkles } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { ConflictMergeDraft, ConflictMode } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const messages: Record<ConflictMode, string> = {
  replace: '已用新版替代并归档旧版',
  keep_old: '已保留旧版，候选新版已驳回',
  merge: '整合版已生效，新旧两版已归档',
  coexist: '已并存保留并记录适用条件',
  todo: '已保留冲突并自动生成项目待办'
}

export function ConflictActions({ id }: { id: string }) {
  const { invoke, bootstrap, toast } = useAppStore()
  const [draft, setDraft] = useState<ConflictMergeDraft | null>(null)
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null)

  const preview = async () => {
    setBusy('preview')
    const result = await invoke<ConflictMergeDraft>(IPC_CHANNELS.KB_PREVIEW_CONFLICT_MERGE, { id })
    setDraft(result)
    setBusy(null)
  }

  const resolve = async (mode: ConflictMode) => {
    setBusy('save')
    const result = await invoke(IPC_CHANNELS.KB_RESOLVE_CONFLICT, { id, mode, draft: draft ?? undefined })
    if (result) {
      await bootstrap()
      toast(messages[mode])
    }
    setBusy(null)
  }

  if (draft) {
    return (
      <div className="notice blue stack gap8">
        <strong>AI 整合稿</strong>
        <span>请核对数值、适用条件和待确认内容。确认后，整合版将生效，两份原文将归档。</span>
        <label className="field">
          <span>标题</span>
          <input type="text" value={draft.title} disabled={!!busy}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label className="field">
          <span>正文</span>
          <textarea rows={6} value={draft.content} disabled={!!busy}
            onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
        </label>
        <div className="row wrap gap8">
          <button className="btn solid sm" disabled={!!busy || !draft.title.trim() || !draft.content.trim()}
            onClick={() => resolve('merge')}>
            <Check size={13} /> 确认整合并生效
          </button>
          <button className="btn sm" disabled={!!busy} onClick={() => setDraft(null)}>取消</button>
        </div>
      </div>
    )
  }

  return (
    <div className="row wrap gap8">
      <button className="btn solid sm" disabled={!!busy} onClick={() => resolve('replace')}>
        以新版替代并归档旧版
      </button>
      <button className="btn sm" disabled={!!busy} onClick={() => resolve('keep_old')}>
        保留旧版，驳回新版
      </button>
      <button className="btn purple sm" disabled={!!busy} onClick={preview}>
        {busy === 'preview'
          ? <><Loader2 size={13} className="spin" /> 正在整合…</>
          : <><Sparkles size={13} /> AI 整合</>}
      </button>
      <button className="btn soft sm" disabled={!!busy} onClick={() => resolve('coexist')}>
        并存并备注适用条件
      </button>
      <button className="btn sm" disabled={!!busy} onClick={() => resolve('todo')}>
        暂不裁决，转为项目待办
      </button>
    </div>
  )
}

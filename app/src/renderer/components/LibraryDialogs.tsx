import { useEffect, useState } from 'react'
import { Check, ChevronDown, Loader2, Sparkles, X } from 'lucide-react'
import { IPC_CHANNELS as IPC } from '@shared/ipc/channels'
import { shortTitle, type Composition } from '@shared/knowledge-library'
import type { KnowledgeCard } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'
import { useOrganization } from '../stores/organization'

export function OrganizeDialog() {
  const { closeModal, invoke, bootstrap, toast, library } = useAppStore()
  const { job, run, edit, dismiss } = useOrganization()
  const [saving, setSaving] = useState(false)
  if (!job) return null
  const { batches, completed, rows, status } = job
  const selected = rows.filter((r) => r.selected)
  const finish = () => {
    dismiss()
    if (useAppStore.getState().modal.type === 'organize') closeModal()
  }
  const apply = async () => {
    setSaving(true)
    if (await invoke(IPC.KB_LIBRARY_CHANGE, { action: 'apply', rows: selected })) {
      await bootstrap()
      finish()
      toast(`已更新 ${selected.length} 张卡片的分类和摘要，合并建议可在「重复与整合」查看`)
    } else setSaving(false)
  }
  const busy = status === 'running'
  // 点击弹窗外区域 = 缩起至右下角任务队列（任务与预览保留，可从队列胶囊恢复）。
  return <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) closeModal() }}><div className="modal-box xl" role="dialog" aria-label="AI 智能整理">
    <div className="m-head">
      <h2>AI 智能整理 · {batches.flat().length} 张</h2>
      <button className="btn ghost sm" onClick={closeModal} disabled={saving} title="收起到右下角任务队列，整理继续进行"><ChevronDown size={14}/> 收起</button>
    </div>
    <div className="m-body stack">
      <div className="notice blue">按产品、项目和个人层分别整理已有卡片，无需重新提取文档。按用途归纳大类，合并同义领域，再按需细分专题。优先复用已有目录，路径最多三级（大类/领域/专题）。手动分类默认不勾选，应用后只更新分类、阶段、标签和摘要。合并须另行确认。</div>
      <div className="between">
        <strong>已处理 {completed} / {batches.length} 批 · 已选 {selected.length} 张</strong>
        {!!rows.length && <button className="btn ghost xs" onClick={() => edit('*', { selected: selected.length !== rows.length })}>
          {selected.length === rows.length ? '取消全选' : '全选'}
        </button>}
      </div>
      {status === 'failed' && <div className="notice amber">本批未完成，之前的预览仍然保留。可重试本批或应用已有结果。</div>}
      {rows.map((r) => <div className="sub-panel stack gap6" key={r.id}>
        <label className="row gap8"><input type="checkbox" checked={r.selected} onChange={(e) => edit(r.id, { selected: e.target.checked })}/>
          <strong>{r.title}</strong><span className="subtle">原分类 · {library.byId[r.id]?.path} {r.method === 'manual' && '（手动）'}</span>
        </label>
        <div className="grid3">
          <label className="field"><span>建议目录</span><input type="text" value={r.path} onChange={(e) => edit(r.id, { path: e.target.value })}/></label>
          <label className="field"><span>阶段</span><input type="text" value={r.stage} onChange={(e) => edit(r.id, { stage: e.target.value })}/></label>
          <label className="field"><span>标签</span><input type="text" value={r.tags.join('，')} onChange={(e) => edit(r.id, { tags: e.target.value.split(/[，,]/) })}/></label>
        </div>
        <textarea aria-label="知识摘要" rows={2} value={r.summary} onChange={(e) => edit(r.id, { summary: e.target.value })}/>
        {r.related.length > 0 && <span className="subtle">关联建议 · {r.reason} · {rows.filter((v) => r.related.includes(v.id)).map((v) => v.title).join('、')}</span>}
      </div>)}
    </div>
    <div className="m-foot">
      <button className="btn" disabled={saving} onClick={finish}>{busy ? '取消整理' : '取消'}</button>
      {status !== 'done' && <button className="btn solid" disabled={busy || saving} onClick={run}>
        {busy ? <Loader2 className="spin" size={14}/> : <Sparkles size={14}/>}
        {busy ? '正在整理…' : status === 'failed' ? '重试本批' : '开始整理'}
      </button>}
      {!!rows.length && <button className="btn solid" disabled={busy || saving || !selected.length} onClick={apply}>应用分类（{selected.length}）</button>}
    </div>
  </div></div>
}

const titles = { merge: '整合知识卡片', product: '沉淀至产品标准层', overview: 'AI 知识综述', compare: '产品差异分析' }

export function CompositionDialog({ ids, kind }: Pick<Composition, 'ids' | 'kind'>) {
  const { cards, projects, invoke, bootstrap, closeModal, toast } = useAppStore()
  const [draft, setDraft] = useState<Composition | null>(null)
  const [busy, setBusy] = useState(false)
  const sources = ids.map((id) => cards.find((c) => c.id === id)).filter((c): c is KnowledgeCard => !!c)
  const writable = kind === 'product' || kind === 'merge'
  const product = projects.find((p) => p.id === sources[0]?.projectId)?.productName
  const load = async (local: boolean) => {
    setBusy(true)
    const result = await invoke<Composition>(IPC.KB_COMPOSE, { ids, kind, local })
    if (result) setDraft(result)
    setBusy(false)
  }
  useEffect(() => {
    // Debounce the development StrictMode remount before starting a model call.
    const timer = setTimeout(() => load(writable), 0)
    return () => clearTimeout(timer)
  }, [ids, kind])
  const apply = async () => {
    setBusy(true)
    const card = await invoke<KnowledgeCard>(IPC.KB_APPLY_COMPOSITION, draft)
    if (card) {
      await bootstrap()
      closeModal()
      toast(card.status === 'pending_review' ? '与产品基线存在冲突，请前往知识冲突裁决' :
        kind === 'product' ? '已沉淀为产品化建议，项目原卡保持不变' : '已整合，原卡及出处可在历史变更中查看')
    } else setBusy(false)
  }
  return <div className="modal-backdrop"><div className="modal-box xl" role="dialog" aria-label={titles[kind]}>
    <div className="m-head"><h2>{titles[kind]}</h2><button className="btn ghost sm" aria-label="关闭" onClick={closeModal}><X size={16}/></button></div>
    <div className="m-body stack">
      {writable && <div className="notice amber">{kind === 'product'
        ? `目标产品「${product}」。请核对脱敏结果并剔除客户专属规则，确认后将创建产品化建议，保留项目原文。`
        : '请检查适用条件和差异。确认后原卡将归档，整合稿沿用首张卡片的类型和目录，并保留全部来源。'}</div>}
      {writable && <div className="between gap8">
        <span className="subtle">{draft?.local ? '本地草稿 · 可直接编辑' : draft ? 'AI 草稿 · 请核对' : ''}</span>
        <button className="btn soft sm" disabled={busy} onClick={() => load(false)}><Sparkles size={14}/> {kind === 'product' ? 'AI 提炼通用能力' : 'AI 整合'}</button>
      </div>}
      {busy && <div className="row gap6"><Loader2 className="spin" size={14}/> 处理中…</div>}
      {draft && (writable ? <>
        <label className="field"><span>标题</span><input type="text" disabled={busy} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })}/></label>
        <label className="field"><span>正文</span><textarea rows={9} disabled={busy} value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })}/></label>
      </> : <><strong>{draft.title}</strong><div style={{ whiteSpace: 'pre-wrap' }}>{draft.content}</div></>)}
      {!busy && !draft && <button className="btn" onClick={() => load(writable)}>重试</button>}
      <strong>依据 · {sources.length} 张</strong>
      {sources.map((c, i) => <details key={c.id} className="sub-panel">
        <summary>[{i + 1}] {shortTitle(c)} · {c.originLabel}</summary>
        <p style={{ whiteSpace: 'pre-wrap' }}>{c.content}</p>
        {c.applicableCondition && <p>适用条件 · {c.applicableCondition}</p>}
      </details>)}
    </div>
    <div className="m-foot">
      <button className="btn" onClick={closeModal}>{writable ? '取消' : '关闭'}</button>
      {writable && <button className="btn solid" disabled={busy || !draft?.title.trim() || !draft.content.trim()} onClick={apply}>
        <Check size={14}/> {kind === 'product' ? '确认脱敏并提交产品层' : '确认整合并归档原卡'}
      </button>}
    </div>
  </div></div>
}

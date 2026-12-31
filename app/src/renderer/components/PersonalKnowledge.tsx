import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Sparkles, X } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { eligibleSource, extractionBatches } from '@shared/personal-knowledge'
import type { KnowledgeCard, PersonalKnowledgeDraft } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

export function ExtractPersonalButton({ visible, selected }: {
  visible: KnowledgeCard[]
  selected: Set<string>
}) {
  const { cards, setModal } = useAppStore()
  if (!visible.some((card) => card.tier !== 'personal')) return null
  const promoted = new Set(cards.filter((c) => c.tier === 'personal').map((c) => c.promotedFromCardId))
  const cardIds = visible.filter((card) =>
    (!selected.size || selected.has(card.id)) && eligibleSource(card) && !promoted.has(card.id)
  ).map((card) => card.id)

  return (
    <button
      className="btn purple xs"
      disabled={!cardIds.length}
      title="默认抽取当前列表，勾选后只抽取列表内已选卡片。跳过待确认项和已沉淀的卡片。"
      onClick={() => setModal({ type: 'extractPersonal', cardIds })}
    >
      <Sparkles size={13} /> AI 抽取个人知识（{cardIds.length}）
    </button>
  )
}

type Candidate = PersonalKnowledgeDraft & { checked: boolean }

export function PersonalKnowledgeModal({ cardIds }: { cardIds: string[] }) {
  const { cards, closeModal, invoke, bootstrap, toast } = useAppStore()
  const [items, setItems] = useState<Candidate[]>([])
  const [completed, setCompleted] = useState(0)
  const [running, setRunning] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const stopped = useRef(false)
  useEffect(() => () => { stopped.current = true }, [])

  const [sources] = useState(() => {
    const ids = new Set(cardIds)
    return cards.filter((c) => ids.has(c.id))
  })
  const batches = extractionBatches(sources)
  const selected = items.filter((item) => item.checked)
  const done = completed === batches.length
  const productCount = sources.filter((c) => c.tier === 'product').length

  const extract = async () => {
    setFailed(false)
    setRunning(true)
    setPausing(false)
    stopped.current = false
    const seen = new Set([
      ...cards.filter((c) => c.tier === 'personal').map((c) => c.content.trim()),
      ...items.map((c) => c.content.trim())
    ])
    for (let i = completed; i < batches.length; i++) {
      const result = await invoke<PersonalKnowledgeDraft[]>(IPC_CHANNELS.KB_EXTRACT_PERSONAL, {
        cardIds: batches[i]
      })
      if (!result) {
        setFailed(true)
        break
      }
      const fresh: Candidate[] = []
      for (const draft of result) {
        if (seen.has(draft.content)) continue
        seen.add(draft.content)
        fresh.push({ ...draft, checked: true })
      }
      setItems((prev) => [...prev, ...fresh])
      setCompleted(i + 1)
      if (stopped.current) break
    }
    setRunning(false)
  }

  const edit = (id: string, patch: Partial<Candidate>) => {
    setItems((prev) => prev.map((item) => item.sourceCardId === id ? { ...item, ...patch } : item))
  }

  const confirm = async () => {
    setSaving(true)
    const result = await invoke<{ created: number }>(IPC_CHANNELS.KB_CONFIRM_PERSONAL, { drafts: selected })
    if (result) {
      await bootstrap()
      closeModal()
      toast(`已沉淀 ${result.created} 条个人知识，跳过 ${selected.length - result.created} 条重复内容`)
    } else {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-box xl" role="dialog" aria-label="AI 抽取个人知识">
        <div className="m-head">
          <h2>AI 抽取个人知识</h2>
          <button className="btn ghost sm" disabled={saving} onClick={closeModal} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice blue stack gap4">
            <strong>产品标准层 {productCount} 张 · 项目客户层 {sources.length - productCount} 张</strong>
            <span>按产品和项目分别脱敏，交给知识提炼模型筛选可复用的方法、步骤和经验。原卡片保持不变。</span>
            <span>个人层知识可跨项目使用。请先检查标题和正文，去除客户信息及专属约定，再确认入库。</span>
          </div>
          <div className="between wrap gap8" aria-live="polite">
            <strong>已处理 {completed} / {batches.length} 批 · 提炼 {items.length} 条</strong>
            {items.length > 0 && (
              <button className="btn ghost xs" disabled={saving}
                onClick={() => setItems(items.map((item) => ({ ...item, checked: selected.length !== items.length })))}>
                {selected.length === items.length ? '取消全选' : '全选'}
              </button>
            )}
          </div>
          {failed && <div className="notice amber">本批抽取失败。可从本批重试，之前的结果已保留。</div>}
          {done && !items.length && <div className="notice">未发现新的可复用经验，未写入个人层。</div>}
          {items.map((item) => {
            const source = sources.find((card) => card.id === item.sourceCardId)
            return (
              <div className="sub-panel stack gap8" key={item.sourceCardId}>
                <label className="row gap8">
                  <input type="checkbox" checked={item.checked} disabled={saving}
                    onChange={(e) => edit(item.sourceCardId, { checked: e.target.checked })} />
                  <strong>纳入个人层</strong>
                </label>
                <details>
                  <summary className="subtle" style={{ cursor: 'pointer' }}>查看来源 · {source?.title}</summary>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{source?.content}</p>
                </details>
                <input type="text" aria-label="个人知识标题" value={item.title} disabled={saving}
                  onChange={(e) => edit(item.sourceCardId, { title: e.target.value })} />
                <textarea rows={4} aria-label="个人知识正文" value={item.content} disabled={saving}
                  onChange={(e) => edit(item.sourceCardId, { content: e.target.value })} />
              </div>
            )
          })}
        </div>
        <div className="m-foot wrap">
          <button className="btn" disabled={saving} onClick={closeModal}>取消</button>
          {running ? (
            <>
              <span className="row gap6 subtle">
                <Loader2 size={14} className="spin" /> 正在抽取第 {completed + 1} 批…
              </span>
              {completed + 1 < batches.length && (
                <button className="btn soft" disabled={pausing} onClick={() => {
                  stopped.current = true
                  setPausing(true)
                }}>
                  {pausing ? '将在本批结束后暂停' : '暂停'}
                </button>
              )}
            </>
          ) : !done && (
            <button className={items.length ? 'btn soft' : 'btn solid'} disabled={saving} onClick={extract}>
              <Sparkles size={14} /> {failed ? '重试本批' : completed ? '继续抽取' : '开始抽取'}
            </button>
          )}
          {items.length > 0 && (
            <button
              className="btn solid"
              disabled={running || saving || !selected.length || selected.some((d) => !d.title.trim() || !d.content.trim())}
              onClick={confirm}
            >
              <Check size={14} /> 确认脱敏并入库（{selected.length}）
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

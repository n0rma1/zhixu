import { useState } from 'react'
import { Check, ChevronDown, Loader2, Sparkles, X } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { compareKnowledge } from '@shared/knowledge-comparison'
import { distinctSources } from '@shared/personal-knowledge'
import type { KnowledgeCard, PersonalKnowledgeDraft } from '@shared/types/domain'
import { usePersonalExtraction, type Candidate } from '../stores/personalExtraction'
import { useAppStore } from '../stores/appStore'

export function ExtractPersonalButton({ visible, selected }: {
  visible: KnowledgeCard[]
  selected: Set<string>
}) {
  const { cards, setModal } = useAppStore()
  const hasJob = usePersonalExtraction((state) => !!state.job)
  const prepare = usePersonalExtraction((state) => state.prepare)
  if (!visible.some((card) => card.tier !== 'personal')) return null
  const sources = distinctSources(visible, selected, cards)

  return (
    <button
      className="btn purple xs"
      disabled={!hasJob && !sources.length}
      title={hasJob ? '打开当前抽取任务' : '默认抽取当前列表，勾选后只抽取列表内已选卡片。跳过待确认项和已沉淀的卡片。'}
      onClick={() => {
        prepare(sources)
        setModal({ type: 'extractPersonal' })
      }}
    >
      <Sparkles size={13} /> {hasJob ? '查看个人知识抽取任务' : `AI 抽取个人知识（${sources.length}）`}
    </button>
  )
}

export function PersonalKnowledgeModal() {
  const { cards, closeModal, invoke, bootstrap, toast, providers, taskRoutes } = useAppStore()
  const { job, run, pause, dismiss, setItems, selectProvider } = usePersonalExtraction()
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<{ id: string; ok: boolean; detail: string } | null>(null)
  if (!job) return null

  const { sources, items, completed, batches, status } = job
  const pausing = status === 'pausing'
  const running = status === 'running' || pausing
  const failed = status === 'failed'
  const done = status === 'done'
  const selected = items.filter((item) => item.checked)
  const personal = cards.filter(c => c.tier === 'personal')
  const pool = personal.map(c => ({ content: c.content, applicableCondition: c.applicableCondition, status: c.status, title: c.title }))
  const checks = items.map(item => {
    const draft = { ...item, status: 'active' as const, applicableCondition: null }
    const match = compareKnowledge(pool, draft)
    if (item.checked && match.kind === 'new') pool.push(draft)
    return match
  })
  const productCount = sources.filter((c) => c.tier === 'product').length

  const routeId = taskRoutes.find((route) => route.taskType === 'extract')?.providerId
  const defaultModel = providers.find((p) => p.id === routeId) || providers.find((p) => p.isDefault) || providers[0]
  const model = job.providerId ? providers.find((p) => p.id === job.providerId) : defaultModel
  const supportsLiveTest = !!model && model.type !== 'ollama'
  const testModel = async () => {
    if (!model || !supportsLiveTest) return
    setTesting(true)
    setTest(null)
    const result = await invoke<{ ok: boolean; detail: string }>(IPC_CHANNELS.MODEL_TEST_CONNECTION, { id: model.id })
    if (result) setTest({ id: model.id, ok: result.ok, detail: result.detail })
    setTesting(false)
  }
  const extract = () => run(
    async (cardIds) => {
      const res = await window.zhixu.invoke<PersonalKnowledgeDraft[]>(IPC_CHANNELS.KB_EXTRACT_PERSONAL, {
        cardIds, providerId: job.providerId
      }).catch(() => { throw new Error('与抽取服务通信失败，请重试本批。') })
      if (!res.ok) throw new Error(`${model?.name || '知识提炼模型'} · ${res.message}`)
      return res.data
    },
    cards.filter((c) => c.tier === 'personal')
  )

  const edit = (id: string, patch: Partial<Candidate>) => {
    setItems(items.map((item) => item.sourceCardId === id ? { ...item, ...patch } : item))
  }

  const finish = () => {
    dismiss()
    if (useAppStore.getState().modal.type === 'extractPersonal') closeModal()
  }

  const confirm = async () => {
    setSaving(true)
    const result = await invoke<{ created: number; conflicts?: number }>(IPC_CHANNELS.KB_CONFIRM_PERSONAL, { drafts: selected })
    if (result) {
      await bootstrap()
      finish()
      const conflicts = result.conflicts || 0
      toast(`新增 ${result.created} 条个人知识 · 重复 ${selected.length - result.created - conflicts} 条 · 冲突待裁决 ${conflicts} 条`)
      if (conflicts) {
        useAppStore.getState().setPage('kb')
        useAppStore.getState().setKbTab('review')
      }
    } else {
      setSaving(false)
    }
  }

  return (
    // 点击弹窗外区域 = 缩起至右下角任务队列（任务与草稿保留，可从队列胶囊恢复）。
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal()
      }}
    >
      <div className="modal-box xl" role="dialog" aria-label="AI 抽取个人知识">
        <div className="m-head">
          <h2>AI 抽取个人知识</h2>
          {status === 'ready' ? (
            <button className="btn ghost sm" onClick={finish} aria-label="关闭">
              <X size={16} />
            </button>
          ) : (
            <button className="btn ghost sm" disabled={saving} onClick={closeModal} title="收起到右下角任务队列">
              <ChevronDown size={16} /> 收起
            </button>
          )}
        </div>
        <div className="m-body stack">
          <div className="notice blue stack gap4">
            <strong>产品标准层 {productCount} 张 · 项目客户层 {sources.length - productCount} 张</strong>
            <span>按产品和项目分别脱敏，交给知识提炼模型筛选可复用的方法、步骤和经验。原卡片保持不变。</span>
            <span>个人层知识可跨项目使用。请先检查分类、标题和正文，去除客户信息及专属约定，再确认入库。</span>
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
          {failed && <div className="notice amber stack gap4" role="alert">
            <strong>第 {completed + 1} 批抽取失败 · {batches[completed].length} 张</strong>
            <span>{job.error}</span>
            <span>{completed ? '已完成的批次和草稿已保留，重试从本批继续。' : '尚未完成任何批次，未写入个人层。'}</span>
          </div>}
          {!done && <div className="row wrap gap8">
            <label className="row gap8">
              <span style={{ whiteSpace: 'nowrap' }}>本次抽取模型</span>
              <select style={{ width: 'auto', maxWidth: 320 }} disabled={running || saving || testing} value={job.providerId || ''} onChange={(e) => { setTest(null); selectProvider(e.target.value) }}>
                <option value="">跟随设置 · {defaultModel?.name || '未配置'}</option>
                {providers.filter((p) => p.id !== defaultModel?.id || p.id === job.providerId).map((p) =>
                  <option key={p.id} value={p.id}>{p.name}</option>)}
                {job.providerId && !model && <option value={job.providerId}>所选模型已不可用</option>}
              </select>
            </label>
            {supportsLiveTest && !running && <>
              <button className="btn sm" disabled={testing || saving} onClick={testModel}>
                {testing ? '检测中…' : '测试实际调用'}
              </button>
              <span className="subtle">测试仅发送固定指令并显示实际通道（不附带卡片，可能消耗少量额度）。</span>
              {test?.id === model?.id && <div role="status" className={`notice ${test.ok ? 'green' : 'amber'}`} style={{ overflowWrap: 'anywhere' }}>
                {test.ok ? '测试通过' : '测试未通过'} · {test.detail}
              </div>}
            </>}
            <span className="subtle">仅将本批和后续批次的脱敏内容提交给所选模型，不修改全局设置。</span>
          </div>}
          {done && !items.length && <div className="notice">未发现新的可复用经验，未写入个人层。</div>}
          {items.map((item, index) => {
            const match = checks[index]
            const source = sources.find((card) => card.id === item.sourceCardId)
            return (
              <div className="sub-panel stack gap8" key={item.sourceCardId}>
                <label className="row gap8">
                  <input type="checkbox" checked={item.checked} disabled={saving}
                    onChange={(e) => edit(item.sourceCardId, { checked: e.target.checked })} />
                  <strong>纳入个人层</strong>
                </label>
                {match.kind === 'duplicate' && <div className="notice">与「{match.card.title}」重复，确认时会跳过。</div>}
                {match.kind === 'conflict' && <div className="notice amber">确认后进入冲突裁决。{match.evidence}</div>}
                <details>
                  <summary className="subtle" style={{ cursor: 'pointer' }}>查看来源 · {source?.title}</summary>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{source?.content}</p>
                </details>
                <input type="text" aria-label="个人知识标题" value={item.title} disabled={saving}
                  onChange={(e) => edit(item.sourceCardId, { title: e.target.value })} />
                <input type="text" aria-label="个人知识分类" placeholder="大类/领域/专题，留空自动归类"
                  value={item.categoryPath || ''} disabled={saving} maxLength={80}
                  onChange={(e) => edit(item.sourceCardId, { categoryPath: e.target.value, categoryEdited: true })} />
                <textarea rows={4} aria-label="个人知识正文" value={item.content} disabled={saving}
                  onChange={(e) => edit(item.sourceCardId, { content: e.target.value })} />
              </div>
            )
          })}
        </div>
        <div className="m-foot wrap">
          <button className="btn" disabled={saving} onClick={finish}>
            {running ? '取消抽取' : items.length ? '放弃结果' : done ? '关闭' : '取消'}
          </button>
          {running ? (
            <>
              <span className="row gap6 subtle">
                <Loader2 size={14} className="spin" /> 正在抽取第 {completed + 1} 批…
              </span>
              {completed + 1 < batches.length && (
                <button className="btn soft" disabled={pausing} onClick={pause}>
                  {pausing ? '将在本批结束后暂停' : '暂停'}
                </button>
              )}
            </>
          ) : !done && (
            <button className={items.length ? 'btn soft' : 'btn solid'} disabled={saving || testing || !model} onClick={extract}>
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

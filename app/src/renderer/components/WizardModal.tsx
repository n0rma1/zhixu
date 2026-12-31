import React, { useEffect, useMemo, useState } from 'react'
import { Plus, Sparkles, X } from 'lucide-react'
import { TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { Deliverable, KnowledgeTier, TemplateSection } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const tierColor = (t: KnowledgeTier) => (t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue')

export const WizardModal: React.FC = () => {
  const { modal, projects, templates, closeModal, setModal } = useAppStore()

  if (modal.type !== 'wizard') return null

  if (projects.length === 0) {
    return (
      <div className="modal-backdrop" onClick={closeModal}>
        <div className="modal-box" onClick={(e) => e.stopPropagation()}>
          <div className="m-head">
            <h2>开始前请先创建项目</h2>
            <button className="btn ghost sm" onClick={closeModal}>
              <X size={16} />
            </button>
          </div>
          <div className="m-body stack">
            <div className="notice blue">
              交付物需要归属到具体项目空间（以启用三层知识隔离与工作流上下文装配）。请先新建一个项目。
            </div>
          </div>
          <div className="m-foot">
            <button className="btn" onClick={closeModal}>
              取消
            </button>
            <button className="btn solid" onClick={() => setModal({ type: 'newProject' })}>
              立即新建项目
            </button>
          </div>
        </div>
      </div>
    )
  }

  const initTpl =
    templates.find((t) => t.id === modal.templateId || t.code === modal.templateId) || templates[0]
  const initProjId = modal.projectId || projects[0]?.id || ''

  return (
    <WizardModalInner
      initTpl={initTpl}
      initProjId={initProjId}
      initReq={modal.req}
      initUpstreams={modal.upstreamIds}
    />
  )
}

const WizardModalInner: React.FC<{
  initTpl: ReturnType<typeof useAppStore.getState>['templates'][number] | undefined
  initProjId: string
  initReq?: string
  initUpstreams?: string[]
}> = ({ initTpl, initProjId, initReq, initUpstreams }) => {
  const {
    projects,
    templates,
    deliverables,
    cards,
    providers,
    closeModal,
    openStudio,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [projectId, setProjectId] = useState(initProjId)
  const [templateId, setTemplateId] = useState(initTpl?.id || '')
  const tpl = templates.find((t) => t.id === templateId) || templates[0]
  const proj = projects.find((p) => p.id === projectId) || projects[0]

  const [title, setTitle] = useState(
    `${proj?.name.split(' · ')[0] || '项目'} · ${tpl?.name || '交付物'}`
  )
  const [requirement, setRequirement] = useState(
    initReq ||
      `依据已确认的上游资料与三层知识，输出完整的《${tpl?.name || '交付物'}》，明确业务边界与可验证标准。`
  )
  const [inputs, setInputs] = useState<Record<string, string>>(
    Object.fromEntries((tpl?.fields || []).map((f) => [f.key, f.val || '']))
  )
  const [upstreamIds, setUpstreamIds] = useState<string[]>(
    initUpstreams || deliverables.filter((d) => d.projectId === initProjId).slice(0, 1).map((d) => d.id)
  )

  const scopedCards = useMemo(
    () =>
      cards.filter(
        (c) =>
          c.tier === 'personal' ||
          (!c.projectReference && c.tier === 'product' && (!proj?.productId || c.productId === proj.productId)) ||
          (c.tier === 'project' && c.projectId === projectId)
      ),
    [cards, projectId, proj?.productId]
  )

  const [refCardIds, setRefCardIds] = useState<string[]>(scopedCards.slice(0, 4).map((c) => c.id))
  const [questions, setQuestions] = useState<Array<{ question: string; quickAnswers: string[] }>>([])
  const [clarifyAnswers, setClarifyAnswers] = useState<string[]>([
    '按暂定方案写入并保留【待确认】标记',
    '严格遵循模板结构、写作规则与质检清单'
  ])
  const [sections, setSections] = useState<TemplateSection[]>(
    (tpl?.sections || []).map((s) => ({ ...s }))
  )
  const [generating, setGenerating] = useState(false)

  useEffect(() => {
    if (!tpl) return
    setSections(tpl.sections.map((s) => ({ ...s })))
    setInputs(Object.fromEntries(tpl.fields.map((f) => [f.key, f.val || ''])))
    setTitle(`${proj?.name.split(' · ')[0] || '项目'} · ${tpl.name}`)
  }, [templateId])

  useEffect(() => {
    setRefCardIds(scopedCards.slice(0, 4).map((c) => c.id))
  }, [projectId])

  const activeProvider = providers.find((p) => p.isDefault) || providers[0]
  const projUpstreams = deliverables.filter((d) => d.projectId === projectId)

  const goStep2 = async () => {
    const qs = await invoke<Array<{ question: string; quickAnswers: string[] }>>(
      IPC_CHANNELS.GENERATION_CLARIFY,
      { projectId, templateId: tpl.id, requirement, refCardIds }
    )
    if (qs && qs.length > 0) {
      setQuestions(qs)
      setClarifyAnswers(qs.map((q) => q.quickAnswers[0] || ''))
    }
    setStep(2)
  }

  const finishGenerate = async () => {
    if (!title.trim() || !requirement.trim()) {
      toast('请填写交付物标题与核心需求说明')
      return
    }
    setGenerating(true)
    const created = await invoke<Deliverable>(IPC_CHANNELS.GENERATION_START_STREAM, {
      projectId,
      templateId: tpl.id,
      title: title.trim(),
      requirement: requirement.trim(),
      inputs,
      upstreamIds,
      refCardIds,
      clarifyAnswers,
      sections
    })
    setGenerating(false)
    if (created) {
      await bootstrap()
      closeModal()
      openStudio(created.id)
      toast(
        created.mode === 'ppt'
          ? `已由 ppt-master 生成 ${created.content.slides?.length || 0} 页 16:9 矢量幻灯片`
          : `已按锁定大纲生成《${created.title}》，自动质检 ${created.qaResult.score} 分`
      )
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>可控创作向导 · {tpl?.name}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>

        <div className="m-body stack">
          <div className="row gap8 wrap">
            <span className={`pill ${step === 1 ? 'blue' : 'green'}`}>① 基本信息、上游与三层知识</span>
            <span>→</span>
            <span className={`pill ${step === 2 ? 'blue' : step > 2 ? 'green' : ''}`}>② AI 追问澄清</span>
            <span>→</span>
            <span className={`pill ${step === 3 ? 'blue' : ''}`}>③ 大纲锁定与分章生成</span>
          </div>

          {step === 1 && (
            <>
              <div className="grid2">
                <label className="field">
                  <span>所属项目</span>
                  <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>交付物模板（切换实时更新表单字段）</span>
                  <select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}（{t.groupLine}）
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="field">
                <span>交付物标题 *</span>
                <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>

              {tpl && tpl.fields.length > 0 && (
                <div className="card card-pad" style={{ background: '#f9fbff' }}>
                  <div className="subtle" style={{ marginBottom: 8 }}>
                    <strong>专属基本信息字段</strong>（由模板配置动态渲染）
                  </div>
                  <div className="grid3">
                    {tpl.fields.map((f) => (
                      <label key={f.key} className="field">
                        <span>{f.label}</span>
                        {f.type === 'select' ? (
                          <select
                            value={inputs[f.key] ?? f.val ?? ''}
                            onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })}
                          >
                            {(f.options || []).map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                            value={inputs[f.key] ?? f.val ?? ''}
                            onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })}
                          />
                        )}
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <label className="field">
                <span>核心需求说明 *</span>
                <textarea rows={3} value={requirement} onChange={(e) => setRequirement(e.target.value)} />
              </label>

              <div className="grid2">
                <div className="card card-pad stack gap6">
                  <strong style={{ fontSize: 12.5 }}>自动装配上游交付物</strong>
                  {projUpstreams.length > 0 ? (
                    projUpstreams.map((u) => (
                      <label key={u.id} className="row gap6" style={{ fontSize: 12.5 }}>
                        <input
                          type="checkbox"
                          checked={upstreamIds.includes(u.id)}
                          onChange={(e) =>
                            setUpstreamIds(
                              e.target.checked
                                ? [...upstreamIds, u.id]
                                : upstreamIds.filter((x) => x !== u.id)
                            )
                          }
                        />
                        {u.title} (V{u.currentVersionNum})
                      </label>
                    ))
                  ) : (
                    <span className="subtle">暂无同项目上游交付物</span>
                  )}
                </div>

                <div className="card card-pad stack gap6">
                  <strong style={{ fontSize: 12.5 }}>勾选三层知识引用（已按项目边界严格隔离）</strong>
                  <div style={{ maxHeight: 140, overflowY: 'auto' }} className="stack gap6">
                    {scopedCards.map((c) => (
                      <label key={c.id} className="row gap6" style={{ fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={refCardIds.includes(c.id)}
                          onChange={(e) =>
                            setRefCardIds(
                              e.target.checked
                                ? [...refCardIds, c.id]
                                : refCardIds.filter((x) => x !== c.id)
                            )
                          }
                        />
                        <span className={`pill ${tierColor(c.tier)}`} style={{ fontSize: 10 }}>
                          {TIER_LABELS[c.tier].slice(0, 2)}
                        </span>
                        <span className="ellipsis">{c.title}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="notice blue">
                <strong>AI 动笔前扫描到 {questions.length} 处缺失/待确认点</strong>
                （先对齐再生成，防幻觉返工）：
              </div>
              {questions.map((q, idx) => (
                <div key={idx} className="card card-pad stack gap8">
                  <strong>
                    问题 {idx + 1}：{q.question}
                  </strong>
                  <input
                    type="text"
                    value={clarifyAnswers[idx] || ''}
                    onChange={(e) => {
                      const next = [...clarifyAnswers]
                      next[idx] = e.target.value
                      setClarifyAnswers(next)
                    }}
                  />
                  <div className="row wrap gap6">
                    {q.quickAnswers.map((qa, qi) => (
                      <button
                        key={qi}
                        className="btn ghost xs"
                        onClick={() => {
                          const next = [...clarifyAnswers]
                          next[idx] = qa
                          setClarifyAnswers(next)
                        }}
                      >
                        快捷填入：{qa}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}

          {step === 3 && (
            <>
              <div className="between">
                <span className="muted">
                  可增删、调序或微调单章编写要求，确认后按锁定大纲分章生成并自动质检：
                </span>
                <button
                  className="btn soft sm"
                  onClick={() =>
                    setSections([...sections, { title: '新增章节', guide: '请填写本章编写要求', req: false }])
                  }
                >
                  <Plus size={13} /> 添加{tpl?.mode === 'table' ? '列' : '章节'}
                </button>
              </div>
              <div className="stack gap8">
                {sections.map((s, i) => (
                  <div key={i} className="card card-pad row gap8" style={{ padding: '10px 12px' }}>
                    <span className="pill blue">{i + 1}</span>
                    <input
                      type="text"
                      value={s.title}
                      style={{ maxWidth: 220, fontWeight: 600 }}
                      onChange={(e) =>
                        setSections(sections.map((x, idx) => (idx === i ? { ...x, title: e.target.value } : x)))
                      }
                    />
                    <input
                      type="text"
                      value={s.guide}
                      placeholder="本章编写要求"
                      onChange={(e) =>
                        setSections(sections.map((x, idx) => (idx === i ? { ...x, guide: e.target.value } : x)))
                      }
                    />
                    <button
                      className="btn ghost xs"
                      disabled={i === 0}
                      onClick={() => {
                        const copy = [...sections]
                        ;[copy[i - 1], copy[i]] = [copy[i], copy[i - 1]]
                        setSections(copy)
                      }}
                    >
                      ↑
                    </button>
                    <button
                      className="btn ghost xs"
                      disabled={i === sections.length - 1}
                      onClick={() => {
                        const copy = [...sections]
                        ;[copy[i + 1], copy[i]] = [copy[i], copy[i + 1]]
                        setSections(copy)
                      }}
                    >
                      ↓
                    </button>
                    <button
                      className="btn danger xs"
                      disabled={sections.length <= 1}
                      onClick={() => setSections(sections.filter((_, idx) => idx !== i))}
                    >
                      删
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="m-foot">
          <span className="subtle" style={{ marginRight: 'auto' }}>
            当前引擎：{activeProvider?.name || '本地 Claude Code CLI'}
          </span>
          {step === 1 && (
            <>
              <button className="btn" onClick={closeModal}>
                取消
              </button>
              <button className="btn solid" onClick={goStep2}>
                下一步 →
              </button>
            </>
          )}
          {step === 2 && (
            <>
              <button className="btn" onClick={() => setStep(1)}>
                ← 上一步
              </button>
              <button className="btn ghost" onClick={() => setStep(3)}>
                跳过追问
              </button>
              <button className="btn solid" onClick={() => setStep(3)}>
                确认并查看大纲 →
              </button>
            </>
          )}
          {step === 3 && (
            <>
              <button className="btn" onClick={() => setStep(2)}>
                ← 上一步
              </button>
              <button className="btn solid" disabled={generating} onClick={finishGenerate}>
                <Sparkles size={14} /> {generating ? '正在分章生成与质检…' : '开始可控生成'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

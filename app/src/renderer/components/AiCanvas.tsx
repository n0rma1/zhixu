import React, { useEffect, useState } from 'react'
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ExternalLink,
  FolderSearch,
  ListTodo,
  Plus,
  RefreshCw,
  Sparkles,
  Wand2
} from 'lucide-react'
import { TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { CanvasBlock, Deliverable, KnowledgeTier } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

const tierBadge = (t: KnowledgeTier) =>
  t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue'

const toneColor = (tone?: string) =>
  tone === 'green'
    ? 'var(--green-text)'
    : tone === 'amber'
      ? 'var(--amber-text)'
      : tone === 'red'
        ? 'var(--red-text)'
        : tone === 'brand'
          ? 'var(--brand-text)'
          : 'var(--text)'

const tonePill = (tone?: string) =>
  tone === 'green'
    ? 'green'
    : tone === 'amber'
      ? 'amber'
      : tone === 'red'
        ? 'red'
        : tone === 'blue'
          ? 'blue'
          : ''

export const AiCanvas: React.FC = () => {
  const {
    aiCanvas,
    aiCanvasLoading,
    projects,
    templates,
    cards,
    deliverables,
    setAiCanvas,
    openDynamicCanvas,
    toggleDrawer,
    setModal,
    openStudio,
    setPage,
    setKbTab,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  // Local interactive state bound to current canvas blocks
  const [clarifyChoices, setClarifyChoices] = useState<Record<string, number>>({})
  const [outlineTitle, setOutlineTitle] = useState('')
  const [outlineTplId, setOutlineTplId] = useState('spec')
  const [outlineProjId, setOutlineProjId] = useState('')
  const [outlineSections, setOutlineSections] = useState<
    Array<{ title: string; guide: string; checked: boolean }>
  >([])
  const [doneActions, setDoneActions] = useState<Set<string>>(new Set())
  const [executing, setExecuting] = useState(false)

  useEffect(() => {
    if (!aiCanvas) return
    const allBlocks = [...aiCanvas.primaryBlocks, ...aiCanvas.secondaryBlocks]
    const nextChoices: Record<string, number> = {}
    for (const blk of allBlocks) {
      if (blk.type === 'clarify') {
        for (const q of blk.questions) {
          nextChoices[q.id] = q.selectedIndex ?? 0
        }
      } else if (blk.type === 'outline') {
        setOutlineTitle(blk.deliverableTitle)
        setOutlineTplId(blk.templateId || aiCanvas.templateId || templates[0]?.id || 'spec')
        setOutlineSections(blk.sections.map((s) => ({ ...s })))
      }
    }
    setClarifyChoices(nextChoices)
    setOutlineProjId(aiCanvas.projectId || projects[0]?.id || '')
    setDoneActions(new Set())
  }, [aiCanvas?.id])

  if (!aiCanvas) return null

  const allBlocks = [...aiCanvas.primaryBlocks, ...aiCanvas.secondaryBlocks]
  const evidenceBlock = allBlocks.find(
    (b): b is Extract<CanvasBlock, { type: 'evidence' }> => b.type === 'evidence'
  )

  const handleActionItem = async (
    item: Extract<CanvasBlock, { type: 'actionList' }>['items'][number]
  ) => {
    if (item.actionKind === 'confirmCard' && item.targetId) {
      setModal({ type: 'confirmCard', cardId: item.targetId })
      return
    }
    if (item.actionKind === 'openStudio' && item.targetId) {
      setAiCanvas(null)
      openStudio(item.targetId)
      return
    }
    if (item.actionKind === 'curateSource' && item.targetId) {
      setModal({ type: 'curateSource', sourceId: item.targetId })
      return
    }
    // Default: convert to project todo
    const created = await invoke(IPC_CHANNELS.TODO_CREATE, {
      projectId: outlineProjId || aiCanvas.projectId || null,
      title: item.title,
      dueDate: item.dueDate || new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
      sourceType: 'qa'
    })
    if (created) {
      setDoneActions((prev) => new Set(prev).add(item.id))
      await bootstrap()
      toast(`已转为待办：「${item.title}」`)
    }
  }

  const runPrimaryAction = async () => {
    const kind = aiCanvas.primaryAction?.kind || 'generateDeliverable'
    setExecuting(true)

    try {
      if (kind === 'generateDeliverable' || kind === 'convertPpt') {
        const tpl = templates.find((t) => t.id === outlineTplId) || templates[0]
        if (!tpl) {
          toast('未找到可用模板')
          return
        }
        const chosenDecisions: string[] = []
        for (const blk of allBlocks) {
          if (blk.type === 'clarify') {
            for (const q of blk.questions) {
              const idx = clarifyChoices[q.id] ?? q.selectedIndex ?? 0
              const ans = q.options[idx] || q.options[0]
              chosenDecisions.push(`- ${q.question} → 选定：${ans}`)
            }
          }
        }
        const activeOutline = outlineSections
          .filter((s) => s.checked)
          .map((s) => ({ title: s.title, guide: s.guide, req: true }))
        const proj = projects.find((p) => p.id === outlineProjId)
        const selectedCardIds =
          evidenceBlock && evidenceBlock.cards.length > 0
            ? evidenceBlock.cards.map((c) => c.cardId)
            : cards
                .filter(
                  (c) =>
                    c.status === 'active' &&
                    (c.tier === 'personal' ||
                      (!c.projectReference && c.tier === 'product' && (!proj?.productId || c.productId === proj.productId)) ||
                      (c.tier === 'project' && c.projectId === outlineProjId))
                )
                .slice(0, 12)
                .map((c) => c.id)

        const upstreamIds = deliverables
          .filter((d) => d.projectId === outlineProjId && d.status === 'confirmed')
          .slice(0, 3)
          .map((d) => d.id)

        const created = await invoke<Deliverable>(IPC_CHANNELS.GENERATION_START_STREAM, {
          projectId: outlineProjId || null,
          templateId: tpl.id,
          title: outlineTitle.trim() || `${proj ? `${proj.name} · ` : ''}${tpl.name}`,
          req: `${aiCanvas.prompt}\n${chosenDecisions.length > 0 ? `\n已确认关键决策：\n${chosenDecisions.join('\n')}` : ''}`,
          inputs: Object.fromEntries(tpl.fields.map((f) => [f.key, f.val || ''])),
          selectedCardIds,
          upstreamDeliverableIds: upstreamIds,
          outline: activeOutline.length > 0 ? activeOutline : tpl.sections
        })
        if (created) {
          await bootstrap()
          setAiCanvas(null)
          openStudio(created.id)
          toast(`已按动态画布装配生成《${created.title}》并在工作室打开`)
        }
        return
      }

      if (kind === 'saveAnalysisCard') {
        const lines: string[] = []
        for (const blk of allBlocks) {
          if (blk.type === 'summary') {
            lines.push(`【${blk.title}】\n${blk.body}`)
            if (blk.bullets?.length) lines.push(blk.bullets.map((b) => `- ${b}`).join('\n'))
          } else if (blk.type === 'comparison') {
            lines.push(`【${blk.title}】`)
            lines.push(blk.columns.join(' | '))
            blk.rows.slice(0, 5).forEach((r) => lines.push(r.join(' | ')))
            if (blk.recommendation) lines.push(`建议：${blk.recommendation}`)
          } else if (blk.type === 'metrics') {
            lines.push(
              blk.items.map((m) => `${m.label}: ${m.value}`).join(' · ')
            )
          }
        }
        const saved = await invoke(IPC_CHANNELS.KB_CREATE_CARD, {
          tier: outlineProjId ? 'project' : 'personal',
          projectId: outlineProjId || null,
          cardType: aiCanvas.canvasKind === 'compare' ? '关键决策' : '项目状态',
          title: aiCanvas.title,
          content: lines.join('\n\n').slice(0, 1200) || aiCanvas.intentSummary,
          originLabel: 'AI 动态画布沉淀'
        })
        if (saved) {
          await bootstrap()
          setAiCanvas(null)
          setPage('kb')
          setKbTab('cards')
          toast('已将动态画布分析结论沉淀至知识卡片库')
        }
        return
      }

      if (kind === 'createTodos') {
        let count = 0
        for (const blk of allBlocks) {
          if (blk.type === 'actionList') {
            for (const it of blk.items) {
              if (doneActions.has(it.id)) continue
              const ok = await invoke(IPC_CHANNELS.TODO_CREATE, {
                projectId: outlineProjId || null,
                title: it.title,
                dueDate: it.dueDate || new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
                sourceType: 'qa'
              })
              if (ok) count++
            }
          }
        }
        await bootstrap()
        toast(`已批量创建 ${count} 条跟进待办`)
      }
    } finally {
      setExecuting(false)
    }
  }

  const renderBlock = (blk: CanvasBlock, key: string) => {
    switch (blk.type) {
      case 'metrics':
        return (
          <div key={key} className="card card-pad stack gap10">
            {blk.title && <h3 style={{ fontSize: 14 }}>{blk.title}</h3>}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${Math.min(4, blk.items.length)}, minmax(0, 1fr))`,
                gap: 10
              }}
            >
              {blk.items.map((m, idx) => (
                <div key={idx} className="sub-panel">
                  <span className="subtle">{m.label}</span>
                  <strong style={{ fontSize: 20, color: toneColor(m.tone) }}>{m.value}</strong>
                  {m.sub && <span className="subtle">{m.sub}</span>}
                </div>
              ))}
            </div>
          </div>
        )

      case 'summary':
        return (
          <div key={key} className="card card-pad stack gap10">
            <div className="between wrap">
              <h3 style={{ fontSize: 14.5 }}>{blk.title}</h3>
              {blk.tone && blk.tone !== 'neutral' && (
                <span className={`pill ${tonePill(blk.tone)}`}>AI 诊断摘要</span>
              )}
            </div>
            <div
              className={`notice ${blk.tone === 'neutral' ? '' : blk.tone || 'blue'}`}
              style={{ whiteSpace: 'pre-wrap' }}
            >
              {blk.body}
            </div>
            {blk.bullets && blk.bullets.length > 0 && (
              <div className="stack gap6">
                {blk.bullets.map((b, i) => (
                  <div key={i} className="sub-panel" style={{ padding: '8px 11px', fontSize: 12.5 }}>
                    • {b}
                  </div>
                ))}
              </div>
            )}
          </div>
        )

      case 'clarify':
        return (
          <div key={key} className="card card-pad stack gap12">
            <div className="between wrap">
              <h3 style={{ fontSize: 14 }}>{blk.title}</h3>
              <span className="pill blue">动态决策题</span>
            </div>
            <div className="stack gap10">
              {blk.questions.map((q, qi) => {
                const picked = clarifyChoices[q.id] ?? q.selectedIndex ?? 0
                return (
                  <div key={q.id} className="sub-panel stack gap8">
                    <div className="between wrap">
                      <strong style={{ fontSize: 12.5 }}>
                        {qi + 1}. {q.question}
                      </strong>
                      {q.reason && <span className="subtle">{q.reason}</span>}
                    </div>
                    <div className="row wrap gap6">
                      {q.options.map((opt, oi) => (
                        <button
                          key={opt}
                          type="button"
                          className={`rtag ${picked === oi ? 'active' : ''}`}
                          onClick={() =>
                            setClarifyChoices((prev) => ({
                              ...prev,
                              [q.id]: oi
                            }))
                          }
                        >
                          {picked === oi ? '✓ ' : ''}
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )

      case 'outline':
        return (
          <div key={key} className="card card-pad stack gap10">
            <div className="between wrap">
              <h3 style={{ fontSize: 14 }}>{blk.title}</h3>
              <button
                type="button"
                className="btn ghost xs"
                onClick={() =>
                  setOutlineSections((prev) => [
                    ...prev,
                    { title: `新增章节 ${prev.length + 1}`, guide: '补充本章编写要求', checked: true }
                  ])
                }
              >
                <Plus size={12} /> 加一章
              </button>
            </div>
            <div className="grid2">
              <label className="field">
                <span>归属项目</span>
                <select value={outlineProjId} onChange={(e) => setOutlineProjId(e.target.value)}>
                  <option value="">不绑定特定项目</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>匹配模板</span>
                <select
                  value={outlineTplId}
                  onChange={(e) => {
                    const nextId = e.target.value
                    setOutlineTplId(nextId)
                    const nextTpl = templates.find((t) => t.id === nextId)
                    if (nextTpl) {
                      setOutlineSections(
                        nextTpl.sections.map((s) => ({
                          title: s.title,
                          guide: s.guide,
                          checked: true
                        }))
                      )
                    }
                  }}
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}（{t.groupLine}）
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>交付物标题</span>
              <input
                type="text"
                value={outlineTitle}
                onChange={(e) => setOutlineTitle(e.target.value)}
              />
            </label>
            <div className="stack gap6">
              {outlineSections.map((sec, idx) => (
                <label
                  key={`${sec.title}_${idx}`}
                  className="sub-panel"
                  style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 9, cursor: 'pointer' }}
                >
                  <input
                    type="checkbox"
                    style={{ width: 15, height: 15, marginTop: 2 }}
                    checked={sec.checked}
                    onChange={(e) =>
                      setOutlineSections((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, checked: e.target.checked } : s))
                      )
                    }
                  />
                  <div className="col flex1">
                    <strong style={{ fontSize: 12.5 }}>{sec.title}</strong>
                    <span className="subtle">{sec.guide}</span>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )

      case 'comparison':
        return (
          <div key={key} className="card card-pad stack gap10">
            <h3 style={{ fontSize: 14 }}>{blk.title}</h3>
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    {blk.columns.map((col, ci) => (
                      <th key={ci}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blk.rows.map((row, ri) => (
                    <tr key={ri}>
                      {blk.columns.map((_, ci) => (
                        <td key={ci}>{row[ci] ?? '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {blk.recommendation && (
              <div className="notice amber">
                <strong>AI 决策建议：</strong>
                {blk.recommendation}
              </div>
            )}
          </div>
        )

      case 'actionList':
        return (
          <div key={key} className="card card-pad stack gap10">
            <h3 style={{ fontSize: 14 }}>{blk.title}</h3>
            <div className="stack gap8">
              {blk.items.map((it) => {
                const isDone = doneActions.has(it.id)
                const btnLabel =
                  it.actionKind === 'confirmCard'
                    ? '确认结论'
                    : it.actionKind === 'openStudio'
                      ? '打开工作室'
                      : it.actionKind === 'curateSource'
                        ? '去整理目录'
                        : '转为待办'
                return (
                  <div
                    key={it.id}
                    className="sub-panel between wrap"
                    style={{ flexDirection: 'row', alignItems: 'center' }}
                  >
                    <div className="col flex1 gap4">
                      <div className="row wrap gap6">
                        {it.badge && (
                          <span className={`pill ${tonePill(it.tone)}`}>{it.badge}</span>
                        )}
                        <strong style={{ fontSize: 12.5 }}>{it.title}</strong>
                      </div>
                      <span className="subtle">{it.detail}</span>
                    </div>
                    <button
                      type="button"
                      className={`btn xs ${isDone ? 'green' : it.actionKind === 'confirmCard' ? 'solid' : 'soft'}`}
                      disabled={isDone}
                      onClick={() => handleActionItem(it)}
                    >
                      {isDone ? (
                        <>
                          <Check size={12} /> 已处理
                        </>
                      ) : it.actionKind === 'confirmCard' ? (
                        <>
                          <CheckCircle2 size={12} /> {btnLabel}
                        </>
                      ) : it.actionKind === 'openStudio' ? (
                        <>
                          <ExternalLink size={12} /> {btnLabel}
                        </>
                      ) : it.actionKind === 'curateSource' ? (
                        <>
                          <FolderSearch size={12} /> {btnLabel}
                        </>
                      ) : (
                        <>
                          <ListTodo size={12} /> {btnLabel}
                        </>
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )

      case 'evidence':
        return (
          <div key={key} className="card card-pad stack gap10">
            <div className="between">
              <h3 style={{ fontSize: 14 }}>
                {blk.title}（{blk.cards.length}）
              </h3>
              <span className="subtle">三层知识实证锚点</span>
            </div>
            <div className="stack gap8">
              {blk.cards.map((c) => (
                <div key={c.cardId} className="sub-panel">
                  <div className="row wrap gap6">
                    <span className={`pill ${tierBadge(c.tier)}`}>{TIER_LABELS[c.tier]}</span>
                    <span className="pill">{c.cardType}</span>
                    <strong style={{ fontSize: 12.5 }}>{c.title}</strong>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-2)' }}>{c.snippet}</div>
                  <span className="mono subtle">{c.origin}</span>
                </div>
              ))}
            </div>
          </div>
        )

      default:
        return null
    }
  }

  return (
    <div className="stack gap14">
      {/* Generative UI Dynamic Canvas Header */}
      <div
        className="between wrap"
        style={{
          padding: '11px 16px',
          borderRadius: 12,
          background: 'var(--brand-soft)',
          border: '1.5px solid var(--brand)'
        }}
      >
        <div className="row wrap gap10">
          <span className="pill blue">
            <Sparkles size={12} />{' '}
            {aiCanvasLoading
              ? '模型正在动态装配页面…'
              : aiCanvas.source === 'llm'
                ? '✦ AI 动态组装画布 (LLM)'
                : '✦ 上下文动态画布'}
          </span>
          <strong style={{ fontSize: 15.5 }}>{aiCanvas.title}</strong>
          <span className="subtle" style={{ color: 'var(--brand-text)' }}>
            {aiCanvas.subtitle}
          </span>
        </div>
        <div className="row wrap gap6">
          <button
            type="button"
            className="btn sm"
            disabled={aiCanvasLoading}
            onClick={() =>
              openDynamicCanvas(aiCanvas.prompt, {
                projectId: outlineProjId || undefined,
                templateId: outlineTplId || undefined,
                useLlm: true
              })
            }
          >
            <RefreshCw size={12} /> 重新装配
          </button>
          {(aiCanvas.canvasKind === 'draft' || aiCanvas.canvasKind === 'ppt') && (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setAiCanvas(null)
                setModal({
                  type: 'wizard',
                  projectId: outlineProjId || undefined,
                  templateId: outlineTplId || undefined,
                  req: aiCanvas.prompt
                })
              }}
            >
              切换完整 3 步向导
            </button>
          )}
          <button type="button" className="btn sm" onClick={() => toggleDrawer(true)}>
            查看对话
          </button>
          <button type="button" className="btn solid sm" onClick={() => setAiCanvas(null)}>
            <ArrowLeft size={13} /> 返回工作台
          </button>
        </div>
      </div>

      {/* Modular Generative UI Grid */}
      <div className={aiCanvas.layout === 'two-column' && aiCanvas.secondaryBlocks.length > 0 ? 'grid-main' : 'stack gap14'}>
        <div className="stack gap14">
          {aiCanvas.primaryBlocks.map((b, i) => renderBlock(b, `p_${i}`))}
        </div>
        {aiCanvas.secondaryBlocks.length > 0 && (
          <div className="stack gap14">
            {aiCanvas.secondaryBlocks.map((b, i) => renderBlock(b, `s_${i}`))}
          </div>
        )}
      </div>

      {/* Bottom Execution Action Bar */}
      {aiCanvas.primaryAction && (
        <div className="card card-pad between wrap">
          <span className="subtle">
            意图依据：<strong>{aiCanvas.intentSummary || aiCanvas.prompt}</strong>
          </span>
          <button
            type="button"
            className="btn solid"
            disabled={executing || aiCanvasLoading}
            onClick={runPrimaryAction}
          >
            {aiCanvas.primaryAction.kind === 'saveAnalysisCard' ? (
              <BookmarkPlus size={14} />
            ) : (
              <Wand2 size={14} />
            )}
            {executing ? '正在执行…' : aiCanvas.primaryAction.label}
          </button>
        </div>
      )}
    </div>
  )
}

import React, { useState } from 'react'
import {
  Archive,
  ArrowRightLeft,
  CheckCircle2,
  Edit3,
  FolderSearch,
  ListTodo,
  Plus,
  RefreshCw,
  Shield,
  Sparkles
} from 'lucide-react'
import { PLAYBOOKS, STATUS_LABELS, TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { isLinkedSource, isWorkspaceCard } from '@shared/project-knowledge'
import type { KnowledgeTier, Project } from '@shared/types/domain'
import heroMountain from '../assets/hero_mountain.png'
import { ExtractPersonalButton } from '../components/PersonalKnowledge'
import { KeyDocsPanel } from '../components/KeyDocsPanel'
import { useAppStore } from '../stores/appStore'

const tierColor = (t: KnowledgeTier) => (t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue')

export const ProjectsPage: React.FC = () => {
  const { projects, deliverables, cards, sources, planTasks, todos, openProject, setPage, setModal } =
    useAppStore()
  const openTodos = todos.filter((t) => !t.done).length

  return (
    <div>
      <div className="page-head">
        <div className="row wrap gap10">
          <h1>项目与计划</h1>
          <div className="tabs">
            <button className="on" onClick={() => setPage('projects')}>
              项目空间 ({projects.length})
            </button>
            <button onClick={() => setPage('plan')}>
              计划排期与待办 ({planTasks.length} 任务 · {openTodos} 待办)
            </button>
          </div>
        </div>
        <div className="row wrap gap8">
          <button className="btn" onClick={() => setModal({ type: 'folderScan' })}>
            <FolderSearch size={14} /> 挂载本地目录
          </button>
          <button className="btn solid" onClick={() => setModal({ type: 'newProject' })}>
            <Plus size={15} /> 新建项目
          </button>
        </div>
      </div>
      {projects.length === 0 ? (
        <div className="card card-pad between wrap">
          <div className="col gap4">
            <strong>暂无项目空间</strong>
            <span className="subtle">点击「新建项目」选择产品 / 售前 / 交付实施工作流剧本，开始组织文档与知识库。</span>
          </div>
          <button className="btn solid sm" onClick={() => setModal({ type: 'newProject' })}>
            <Plus size={14} /> 新建项目
          </button>
        </div>
      ) : (
      <div className="grid3">
        {projects.map((p) => {
          const docs = deliverables.filter((d) => d.projectId === p.id)
          const pCards = cards.filter((c) => isWorkspaceCard(p, c))
          const pSrcs = sources.filter((s) => isLinkedSource(p, s))
          return (
            <div key={p.id} className="card card-pad stack">
              <div className="between">
                <div className="row">
                  <span className="proj-dot" style={{ background: p.color, width: 10, height: 10 }} />
                  <strong style={{ fontSize: 15 }}>{p.name}</strong>
                </div>
                <span className="pill blue">{p.line}</span>
              </div>
              <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.55 }}>
                {p.description}
              </p>
              <div className="notice">
                <strong>关联产品基线：</strong>
                {p.productName || '未关联'}
                <br />
                <strong>AI 风险提示：</strong>
                {p.profile.risks}
              </div>
              <div className="row wrap gap6">
                <span className="pill">{docs.length} 份交付物</span>
                <span className="pill cyan">{pCards.length} 张知识卡片</span>
                <span className="pill green">{pSrcs.length} 个挂载目录</span>
              </div>
              <div className="between" style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                <button className="btn sm" onClick={() => setModal({ type: 'folderScan', projectId: p.id })}>
                  挂载目录
                </button>
                <button className="btn solid sm" onClick={() => openProject(p.id)}>
                  进入项目空间 →
                </button>
              </div>
            </div>
          )
        })}
      </div>
      )}
    </div>
  )
}

export const ProjectDetailPage: React.FC = () => {
  const {
    activeProjectId,
    projects,
    deliverables,
    sources,
    cards,
    templates,
    setPage,
    openProject,
    openStudio,
    setModal,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(new Set())

  const p = projects.find((x) => x.id === activeProjectId) || projects[0]
  if (!p) {
    return (
      <div className="card card-pad stack">
        <p className="subtle">暂无项目，请先新建一个项目。</p>
        <button className="btn solid sm" style={{ alignSelf: 'flex-start' }} onClick={() => setModal({ type: 'newProject' })}>
          新建项目
        </button>
      </div>
    )
  }

  const pb = PLAYBOOKS[p.line] || PLAYBOOKS['交付实施']
  const docs = deliverables.filter((d) => d.projectId === p.id)
  const srcs = sources.filter((s) => isLinkedSource(p, s))
  const pCards = cards.filter((c) => isWorkspaceCard(p, c))
  const productSpace = p.line === '产品' && !!p.productId
  const productCardCount = pCards.filter((c) => c.tier === 'product').length
  const pendingCount = pCards.filter((c) => c.cardType === '待确认项').length

  const batchArchive = async () => {
    const ids = Array.from(selectedCardIds)
    if (ids.length === 0) return
    const res = await invoke<{ archived: number }>(IPC_CHANNELS.KB_BATCH_ARCHIVE_CARDS, { ids })
    if (res) {
      setSelectedCardIds(new Set())
      await bootstrap()
      toast(`已批量归档 ${res.archived} 张知识卡片`)
    }
  }

  const batchToTodo = async () => {
    const ids = Array.from(selectedCardIds)
    if (ids.length === 0) return
    const res = await invoke<{ created: number }>(IPC_CHANNELS.KB_BATCH_CARDS_TO_TODO, { ids, projectId: p.id })
    if (res) {
      setSelectedCardIds(new Set())
      await bootstrap()
      toast(`已批量将 ${res.created} 张卡片转为项目待办`)
    }
  }

  const resync = async (id: string) => {
    const res = await invoke<{ report: { skippedUnchanged: number; keyFilesCount: number } }>(
      IPC_CHANNELS.SOURCE_SYNC_NOW,
      { id, extractMode: 'catalog_only' }
    )
    if (res) {
      await bootstrap()
      toast(`目录编目已刷新：跳过未改 ${res.report.skippedUnchanged} 份，识别 ${res.report.keyFilesCount} 份核心关键文档`)
    }
  }

  const convertCardToTodo = async (id: string) => {
    const todo = await invoke(IPC_CHANNELS.KB_CARD_TO_TODO, { id, projectId: p.id })
    if (todo) {
      await bootstrap()
      toast('已转为项目待办')
    }
  }

  const archiveCard = async (id: string) => {
    await invoke(IPC_CHANNELS.KB_ARCHIVE_CARD, { id })
    await bootstrap()
    toast('已归档该卡片')
  }

  const handoffDelivery = async () => {
    const created = await invoke<Project>(IPC_CHANNELS.PROJECT_HANDOFF_TO_DELIVERY, { projectId: p.id })
    if (created) {
      await bootstrap()
      openProject(created.id)
      toast(`已中标转入交付项目《${created.name}》`)
    }
  }

  return (
    <div>
      <div
        className="page-head sub-banner"
        style={{
          backgroundImage: `linear-gradient(90deg, rgba(244,248,255,0.92) 0%, rgba(244,248,255,0.55) 58%, rgba(244,248,255,0.12) 100%), url(${heroMountain})`
        }}
      >
        <div className="col gap4">
          <div className="row gap8">
            <button className="btn ghost sm" onClick={() => setPage('projects')}>
              ← 项目列表
            </button>
            <span className="pill blue">{p.line}</span>
            {p.productName && <span className="pill cyan">关联产品：{p.productName}</span>}
          </div>
          <h1>{p.name}</h1>
        </div>
        <div className="row gap8 wrap">
          {p.line === '售前' && (
            <button className="btn green" onClick={handoffDelivery}>
              <ArrowRightLeft size={14} /> 中标转交付
            </button>
          )}
          <button className="btn" onClick={() => setModal({ type: 'folderScan', projectId: p.id })}>
            <FolderSearch size={14} /> 扫描目录
          </button>
          <button className="btn" onClick={() => setModal({ type: 'weeklyReport', projectId: p.id })}>
            <Sparkles size={14} /> 生成周报
          </button>
          <button
            className="btn solid"
            onClick={() =>
              setModal({
                type: 'wizard',
                projectId: p.id,
                templateId: pb[Math.min(p.stageIdx, pb.length - 1)].id
              })
            }
          >
            <Plus size={14} /> 新建交付物
          </button>
        </div>
      </div>

      {/* Playbook Stage Chain */}
      <div className="card card-pad" style={{ marginBottom: 14 }}>
        <div className="between" style={{ marginBottom: 10 }}>
          <h3>项目阶段与交付物工作流链路</h3>
          <span className="subtle">上游完成后，下游自动亮起「AI 生成」并继承上下文</span>
        </div>
        <div className="chain">
          {pb.map((step, i) => {
            const tpl = templates.find((t) => t.code === step.id)
            const existing = docs.find((d) => d.templateId === tpl?.id)
            const ready = !existing && (i === 0 || i <= p.stageIdx)
            return (
              <React.Fragment key={step.id}>
                {i > 0 && <span className="chain-arrow">→</span>}
                <div className={`chain-node ${existing ? 'done' : ready ? 'ready' : ''}`} style={{ minWidth: 148 }}>
                  <div className="between">
                    <span className="subtle">阶段 {i + 1}</span>
                    {existing ? (
                      <span className="pill green">{STATUS_LABELS[existing.status]}</span>
                    ) : ready ? (
                      <span className="pill blue">可生成</span>
                    ) : (
                      <span className="pill">待上游</span>
                    )}
                  </div>
                  <strong style={{ fontSize: 13 }}>{step.name}</strong>
                  <div style={{ marginTop: 4 }}>
                    {existing ? (
                      <button className="btn xs" onClick={() => openStudio(existing.id)}>
                        打开 V{existing.currentVersionNum}
                      </button>
                    ) : (
                      <button
                        className={`btn ${ready ? 'solid' : 'ghost'} xs`}
                        onClick={() => setModal({ type: 'wizard', projectId: p.id, templateId: step.id })}
                      >
                        <Sparkles size={11} /> AI 生成
                      </button>
                    )}
                  </div>
                </div>
              </React.Fragment>
            )
          })}
        </div>
      </div>

      <div className="grid2" style={{ marginBottom: 14 }}>
        <div className="card card-pad stack gap10">
          <div className="between">
            <h3>AI 自动汇总 · 项目档案</h3>
            <span className="pill purple">随目录同步自动更新</span>
          </div>
          <div className="grid2" style={{ fontSize: 12.5 }}>
            <div>
              <span className="subtle">业务方/干系人</span>
              <div style={{ marginTop: 2 }}>
                <strong>{p.profile.client}</strong>
                <br />
                {p.profile.sponsor}
              </div>
            </div>
            <div>
              <span className="subtle">当前进展</span>
              <div style={{ marginTop: 2 }}>{p.profile.status}</div>
            </div>
          </div>
          <div style={{ fontSize: 12.5 }}>
            <span className="subtle">核心交付范围</span>
            <div style={{ marginTop: 2 }}>{p.profile.scope}</div>
          </div>
          <div className="notice amber">
            <strong>重点待澄清 / 风险：</strong>
            {p.profile.risks}
          </div>
        </div>

        <div className="card card-pad stack gap10">
          <div className="between">
            <h3>关联本地目录资料源</h3>
            <button className="btn soft xs" onClick={() => setModal({ type: 'folderScan', projectId: p.id })}>
              + 添加目录
            </button>
          </div>
          {srcs.map((s) => (
            <div key={s.id} className="lrow" style={{ padding: '8px 0' }}>
              <FolderSearch size={16} />
              <div className="col flex1">
                <div className="row gap6">
                  <strong className="ellipsis">{s.name}</strong>
                  <span className={`pill ${tierColor(s.tier)}`}>{TIER_LABELS[s.tier]}</span>
                </div>
                <span className="mono subtle ellipsis">{s.rootPath}</span>
                <span className="subtle">
                  Word {s.stats.docx} · Excel {s.stats.xlsx} · PDF {s.stats.pdf} · MD {s.stats.md} · TXT {s.stats.txt}
                  {s.stats.code ? ` · 代码 ${s.stats.code}` : ''}
                </span>
              </div>
              <div className="row gap6">
                <button
                  className="btn soft xs"
                  onClick={() => setModal({ type: 'curateSource', sourceId: s.id })}
                >
                  <Sparkles size={12} /> 整理提炼
                </button>
                <button className="btn xs" onClick={() => resync(s.id)}>
                  <RefreshCw size={12} /> 同步
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <KeyDocsPanel
          projectId={p.id}
          title={productSpace ? '产品空间关键文档' : '本项目已定位关键文档（蓝图 / 需求 / 设计 / 计划）'}
        />
      </div>

      <div className="card">
        <div className="card-head wrap">
          <div className="row wrap gap8">
            {productSpace ? (
              <>
                <h3>产品空间知识卡片（{pCards.length} 张）</h3>
                <span className="pill cyan">产品标准层 {productCardCount}</span>
                <span className="pill blue">项目专属 {pCards.length - productCardCount}</span>
              </>
            ) : (
              <h3>本项目专属知识卡片（{pCards.length} 张 · 默认强隔离仅本项目可见）</h3>
            )}
            {pCards.length > 0 && (
              <>
                <button
                  className="btn ghost xs"
                  onClick={() =>
                    setSelectedCardIds(
                      selectedCardIds.size === pCards.length
                        ? new Set()
                        : new Set(pCards.map((c) => c.id))
                    )
                  }
                >
                  {selectedCardIds.size === pCards.length ? '取消全选' : '全选'}
                </button>
                {pendingCount > 0 && (
                  <button
                    className="btn ghost xs"
                    onClick={() =>
                      setSelectedCardIds(
                        new Set(pCards.filter((c) => c.cardType === '待确认项').map((c) => c.id))
                      )
                    }
                  >
                    仅选待确认 ({pendingCount})
                  </button>
                )}
              </>
            )}
          </div>
          <div className="row wrap gap6">
            <ExtractPersonalButton visible={pCards} selected={selectedCardIds} />
            {selectedCardIds.size > 0 && (
              <>
                <button
                  className="btn solid xs"
                  onClick={() => {
                    const ids = Array.from(selectedCardIds)
                    setSelectedCardIds(new Set())
                    setModal({ type: 'batchConfirmCards', cardIds: ids })
                  }}
                >
                  <CheckCircle2 size={12} /> 批量确认 ({selectedCardIds.size})
                </button>
                <button className="btn soft xs" onClick={batchToTodo}>
                  <ListTodo size={12} /> 批量转待办 ({selectedCardIds.size})
                </button>
                <button className="btn danger xs" onClick={batchArchive}>
                  <Archive size={12} /> 批量归档 ({selectedCardIds.size})
                </button>
              </>
            )}
            <button className="btn ghost xs" onClick={() => setPage('kb')}>
              进入三层知识库 →
            </button>
          </div>
        </div>
        <div>
          {pCards.length > 0 ? (
            pCards.map((c) => {
              const isPendingConfirm = c.cardType === '待确认项'
              const isChecked = selectedCardIds.has(c.id)
              return (
                <div
                  key={c.id}
                  className="lrow"
                  style={{
                    alignItems: 'flex-start',
                    background: isChecked
                      ? 'var(--brand-soft)'
                      : isPendingConfirm
                        ? 'var(--amber-soft)'
                        : undefined
                  }}
                >
                  <input
                    type="checkbox"
                    style={{ width: 15, height: 15, marginTop: 3, flexShrink: 0 }}
                    checked={isChecked}
                    onChange={() =>
                      setSelectedCardIds((prev) => {
                        const next = new Set(prev)
                        if (next.has(c.id)) next.delete(c.id)
                        else next.add(c.id)
                        return next
                      })
                    }
                  />
                  <span className={`pill ${isPendingConfirm ? 'amber' : 'blue'}`}>{c.cardType}</span>
                  <div className="col flex1 gap4">
                    <div className="row wrap gap6">
                      {productSpace && (
                        <span className={`pill ${tierColor(c.tier)}`}>
                          {c.tier === 'product' ? '产品标准层' : '项目专属'}
                        </span>
                      )}
                      <strong>{c.title}</strong>
                    </div>
                    <span className="muted" style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
                      {c.content}
                    </span>
                    <span className="subtle">
                      出处：{c.originLabel} · {c.versionLabel}
                    </span>
                  </div>
                  <div className="row wrap gap6" style={{ justifyContent: 'flex-end', maxWidth: 310 }}>
                    {isPendingConfirm && (
                      <>
                        <button
                          className="btn solid xs"
                          onClick={() => setModal({ type: 'confirmCard', cardId: c.id })}
                        >
                          <CheckCircle2 size={12} /> 确认结论
                        </button>
                        <button className="btn soft xs" onClick={() => convertCardToTodo(c.id)}>
                          <ListTodo size={12} /> 转待办
                        </button>
                      </>
                    )}
                    <button
                      className="btn ghost xs"
                      onClick={() => setModal({ type: 'editCard', cardId: c.id })}
                    >
                      <Edit3 size={12} /> 编辑
                    </button>
                    <button
                      className="btn purple xs"
                      onClick={() => setModal({ type: 'promote', cardId: c.id })}
                    >
                      <Shield size={12} /> 沉淀至个人层
                    </button>
                    <button className="btn ghost xs" onClick={() => archiveCard(c.id)}>
                      <Archive size={12} /> 归档
                    </button>
                  </div>
                </div>
              )
            })
          ) : (
            <div className="card-pad subtle">
              {productSpace ? '本空间及关联产品暂无生效卡片。' : '当前项目暂无专属卡片。'}
              请在关联目录中选择「整理提炼」。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

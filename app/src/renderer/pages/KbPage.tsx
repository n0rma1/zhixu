import React, { useMemo, useState } from 'react'
import {
  Archive,
  Check,
  CheckCircle2,
  Edit3,
  FolderSearch,
  ListTodo,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2
} from 'lucide-react'
import { TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { KnowledgeCardType, KnowledgeTier } from '@shared/types/domain'
import { KeyDocsPanel } from '../components/KeyDocsPanel'
import { useAppStore } from '../stores/appStore'
import { SettingsPage } from './SettingsPage'

const tierColor = (t: KnowledgeTier) => (t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue')

interface LinkageNode {
  id: string
  title: string
  sub: string
  badge: string
  links: string[]
}

export const KbPage: React.FC = () => {
  const {
    kbTab,
    setKbTab,
    cards,
    sources,
    queue,
    conflicts,
    projects,
    deliverables,
    planTasks,
    personalProfile,
    setModal,
    openStudio,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const [tierFilter, setTierFilter] = useState<'all' | KnowledgeTier>('all')
  const [typeFilter, setTypeFilter] = useState<'all' | KnowledgeCardType>('all')
  const [search, setSearch] = useState('')
  const [queueSearch, setQueueSearch] = useState('')
  const [selectedCardIds, setSelectedCardIds] = useState<Set<string>>(new Set())
  const [selectedQueueIds, setSelectedQueueIds] = useState<Set<string>>(new Set())
  const [selectedLinkId, setSelectedLinkId] = useState<string>('')
  const [newHabitText, setNewHabitText] = useState('')
  const [addingHabit, setAddingHabit] = useState(false)

  const pendingConfirmCount = useMemo(
    () => cards.filter((c) => c.cardType === '待确认项').length,
    [cards]
  )
  const conflictCardIds = useMemo(
    () => new Set(conflicts.map((cf) => cf.newCardId)),
    [conflicts]
  )
  const legacyQueue = useMemo(
    () => queue.filter((q) => !conflictCardIds.has(q.id)),
    [queue, conflictCardIds]
  )
  const reviewCount = conflicts.length

  const filteredCards = cards.filter((c) => {
    if (tierFilter !== 'all' && c.tier !== tierFilter) return false
    if (typeFilter !== 'all' && c.cardType !== typeFilter) return false
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      if (!(c.title + c.content + c.originLabel).toLowerCase().includes(q)) return false
    }
    return true
  })

  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase()
    if (!q) return queue
    return queue.filter((c) =>
      (c.title + c.content + c.originLabel + c.cardType).toLowerCase().includes(q)
    )
  }, [queue, queueSearch])

  // Real-data 4-column knowledge linkage topology
  const linkageTopology = useMemo(() => {
    const topSources = sources.slice(0, 6)
    const topCards = cards.slice(0, 6)
    const topDelivs = deliverables.slice(0, 6)
    const topTasks = planTasks.slice(0, 6)

    const col1: LinkageNode[] = topSources.map((s) => {
      const relCards = topCards
        .filter(
          (c) =>
            c.tier === s.tier &&
            ((s.projectId && c.projectId === s.projectId) ||
              (s.productId && c.productId === s.productId) ||
              s.tier === 'personal')
        )
        .map((c) => `c:${c.id}`)
      const relDelivs = topDelivs
        .filter(
          (d) =>
            (s.projectId && d.projectId === s.projectId) ||
            d.citations.some((ci) => relCards.includes(`c:${ci.cardId}`))
        )
        .map((d) => `d:${d.id}`)
      const relTasks = topTasks
        .filter((t) => s.projectId && t.projectId === s.projectId)
        .map((t) => `t:${t.id}`)
      return {
        id: `s:${s.id}`,
        title: s.name,
        sub: s.rootPath,
        badge: TIER_LABELS[s.tier],
        links: [...relCards, ...relDelivs, ...relTasks]
      }
    })

    const col2: LinkageNode[] = topCards.map((c) => {
      const relSrcs = topSources
        .filter(
          (s) =>
            c.tier === s.tier &&
            ((s.projectId && c.projectId === s.projectId) ||
              (s.productId && c.productId === s.productId) ||
              s.tier === 'personal')
        )
        .map((s) => `s:${s.id}`)
      const relDelivs = topDelivs
        .filter(
          (d) =>
            d.citations.some((ci) => ci.cardId === c.id) ||
            (c.projectId && d.projectId === c.projectId)
        )
        .map((d) => `d:${d.id}`)
      const relTasks = topTasks
        .filter((t) => c.projectId && t.projectId === c.projectId)
        .map((t) => `t:${t.id}`)
      return {
        id: `c:${c.id}`,
        title: c.title,
        sub: `${TIER_LABELS[c.tier]} · ${c.cardType}`,
        badge: c.usedCount > 0 ? `引用 ${c.usedCount}` : c.versionLabel,
        links: [...relSrcs, ...relDelivs, ...relTasks]
      }
    })

    const col3: LinkageNode[] = topDelivs.map((d) => {
      const relCards = topCards
        .filter(
          (c) =>
            d.citations.some((ci) => ci.cardId === c.id) ||
            (d.projectId && c.projectId === d.projectId)
        )
        .map((c) => `c:${c.id}`)
      const relSrcs = topSources
        .filter((s) => d.projectId && s.projectId === d.projectId)
        .map((s) => `s:${s.id}`)
      const relTasks = topTasks
        .filter((t) => d.projectId && t.projectId === d.projectId)
        .map((t) => `t:${t.id}`)
      return {
        id: `d:${d.id}`,
        title: d.title,
        sub: `${d.mode.toUpperCase()} · V${d.currentVersionNum}`,
        badge: d.status === 'confirmed' ? '已确认' : '草稿',
        links: [...relSrcs, ...relCards, ...relTasks]
      }
    })

    const col4: LinkageNode[] = topTasks.map((t) => {
      const relSrcs = topSources.filter((s) => s.projectId === t.projectId).map((s) => `s:${s.id}`)
      const relCards = topCards.filter((c) => c.projectId === t.projectId).map((c) => `c:${c.id}`)
      const relDelivs = topDelivs.filter((d) => d.projectId === t.projectId).map((d) => `d:${d.id}`)
      return {
        id: `t:${t.id}`,
        title: t.name,
        sub: `${t.status} · ${t.pct}%`,
        badge: t.priority.split(' ')[0],
        links: [...relSrcs, ...relCards, ...relDelivs]
      }
    })

    const all = [...col1, ...col2, ...col3, ...col4]
    const activeNode = all.find((n) => n.id === selectedLinkId) || col1[0] || col2[0] || null
    const linkedSet = new Set<string>(activeNode ? [activeNode.id, ...activeNode.links] : [])
    return { col1, col2, col3, col4, activeNode, linkedSet }
  }, [sources, cards, deliverables, planTasks, selectedLinkId])

  const reviewQueue = async (id: string, action: 'approve' | 'reject') => {
    await invoke(IPC_CHANNELS.KB_REVIEW_QUEUE, { id, action })
    setSelectedQueueIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    await bootstrap()
    toast(action === 'approve' ? '卡片已采纳进入可引用知识库' : '已驳回该候选卡片')
  }

  const approveSelectedOrAll = async () => {
    const ids = Array.from(selectedQueueIds)
    const res = await invoke<{ approved: number }>(
      IPC_CHANNELS.KB_BATCH_APPROVE_QUEUE,
      ids.length > 0 ? { ids } : undefined
    )
    if (res) {
      setSelectedQueueIds(new Set())
      await bootstrap()
      toast(`已批量采纳 ${res.approved} 张提炼卡片`)
    }
  }

  const rejectSelectedOrAll = async (clearAll = false) => {
    const ids = clearAll ? undefined : Array.from(selectedQueueIds)
    if (!clearAll && (!ids || ids.length === 0)) return
    const res = await invoke<{ rejected: number }>(
      IPC_CHANNELS.KB_BATCH_REJECT_QUEUE,
      ids ? { ids } : undefined
    )
    if (res) {
      setSelectedQueueIds(new Set())
      await bootstrap()
      toast(`已清理驳回 ${res.rejected} 条候选卡片`)
    }
  }

  const convertCardToTodo = async (id: string) => {
    const todo = await invoke(IPC_CHANNELS.KB_CARD_TO_TODO, { id })
    if (todo) {
      await bootstrap()
      toast('已转为项目待办，可在「项目与计划 → 计划排期与待办」持续跟进')
    }
  }

  const archiveCard = async (id: string) => {
    await invoke(IPC_CHANNELS.KB_ARCHIVE_CARD, { id })
    setSelectedCardIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    await bootstrap()
    toast('已归档该卡片（退出新检索候选，历史交付物快照不受影响）')
  }

  const batchArchiveSelectedCards = async () => {
    const ids = Array.from(selectedCardIds)
    if (ids.length === 0) return
    const res = await invoke<{ archived: number }>(IPC_CHANNELS.KB_BATCH_ARCHIVE_CARDS, { ids })
    if (res) {
      setSelectedCardIds(new Set())
      await bootstrap()
      toast(`已批量归档 ${res.archived} 张知识卡片`)
    }
  }

  const batchSelectedCardsToTodo = async () => {
    const ids = Array.from(selectedCardIds)
    if (ids.length === 0) return
    const res = await invoke<{ created: number }>(IPC_CHANNELS.KB_BATCH_CARDS_TO_TODO, { ids })
    if (res) {
      setSelectedCardIds(new Set())
      await bootstrap()
      toast(`已批量将 ${res.created} 张知识卡片转为跟进待办`)
    }
  }

  const resolveConflict = async (id: string, mode: 'replace' | 'coexist' | 'todo') => {
    await invoke(IPC_CHANNELS.KB_RESOLVE_CONFLICT, { id, mode })
    await bootstrap()
    toast(
      mode === 'replace'
        ? '已用新版替代并归档旧版（保留历史追溯链）'
        : mode === 'coexist'
          ? '已并存保留并记录适用条件'
          : '已保留冲突并自动生成项目待办'
    )
  }

  const syncSource = async (id: string) => {
    const res = await invoke<{
      report: { skippedUnchanged: number; parsedFiles: number; keyFilesCount: number; noiseFilesCount: number }
    }>(IPC_CHANNELS.SOURCE_SYNC_NOW, { id, extractMode: 'catalog_only' })
    if (res) {
      await bootstrap()
      toast(
        `编目同步完成：跳过未改 ${res.report.skippedUnchanged} 份，更新 ${res.report.parsedFiles} 份（识别 ${res.report.keyFilesCount} 份关键文档），可点击「整理与提炼工作流」精选入库`
      )
    }
  }

  const removeSource = async (id: string) => {
    await invoke(IPC_CHANNELS.SOURCE_REMOVE, { id })
    await bootstrap()
    toast('已移除目录挂载（原文件不受影响，历史交付物引用快照保持完好）')
  }

  const savePersonalHabit = async () => {
    const text = newHabitText.trim()
    if (!text) return toast('请输入要记住的个人写作或整理习惯')
    setAddingHabit(true)
    const created = await invoke(IPC_CHANNELS.KB_CREATE_CARD, {
      tier: 'personal',
      cardType: '案例经验',
      title: `个人写作习惯 · ${text.slice(0, 18)}`,
      content: text,
      originLabel: '个人档案手工添加'
    })
    setAddingHabit(false)
    if (created) {
      setNewHabitText('')
      await bootstrap()
      toast('已保存个人写作习惯，后续起草自动召回参考')
    }
  }

  const personalCards = cards.filter((c) => c.tier === 'personal')

  const renderLinkColumn = (heading: string, list: LinkageNode[]) => (
    <div className="link-col">
      <div className="link-col-hd">{heading}</div>
      {list.length > 0 ? (
        list.map((n) => {
          const isSel = linkageTopology.activeNode?.id === n.id
          const isLinked = linkageTopology.linkedSet.has(n.id)
          // Keep row ranges visible when several cards share a long file name.
          const range = n.id.startsWith('c:') ? n.title.match(/\s+(L\d+[-–]L?\d+)$/) : null
          return (
            <button
              key={n.id}
              type="button"
              className={`link-node ${isSel ? 'selected' : isLinked ? 'linked' : 'dim'}`}
              title={`${n.title}\n${n.sub} · ${n.badge}`}
              aria-pressed={isSel}
              onClick={() => setSelectedLinkId(n.id)}
              onDoubleClick={() => {
                if (n.id.startsWith('d:')) openStudio(n.id.slice(2))
              }}
            >
              <span className="link-node-top">
                <b className="ellipsis">{range ? n.title.slice(0, range.index) : n.title}</b>
                {range && <span className="mono ellipsis">{range[1]}</span>}
              </span>
              <span className="link-node-meta">
                {n.id.startsWith('s:') ? (
                  <span className="mono ellipsis" dir="rtl">
                    <bdi dir="ltr">{n.sub}</bdi>
                  </span>
                ) : (
                  <span className="ellipsis">{n.sub}</span>
                )}
                <span className={`pill ellipsis ${isLinked ? 'blue' : ''}`}>{n.badge}</span>
              </span>
            </button>
          )
        })
      ) : (
        <div className="link-empty subtle">暂无条目</div>
      )}
    </div>
  )

  return (
    <div className="stack gap14">
      {/* V0.3 Unified Header: 知识与配置 */}
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div className="row wrap gap10">
          <h1>知识与配置</h1>
          <div className="tabs">
            <button className={kbTab === 'sources' ? 'on' : ''} onClick={() => setKbTab('sources')}>
              目录挂载与关联 ({sources.length})
            </button>
            <button className={kbTab === 'cards' ? 'on' : ''} onClick={() => setKbTab('cards')}>
              三层知识卡片 ({cards.length})
            </button>
            <button className={kbTab === 'review' ? 'on' : ''} onClick={() => setKbTab('review')}>
              知识冲突裁决
              {reviewCount > 0 && (
                <span className="pill amber" style={{ padding: '0 6px', fontSize: 10.5 }}>
                  {reviewCount}
                </span>
              )}
            </button>
            <button className={kbTab === 'profile' ? 'on' : ''} onClick={() => setKbTab('profile')}>
              个人档案与习惯
            </button>
            <button className={kbTab === 'settings' ? 'on' : ''} onClick={() => setKbTab('settings')}>
              模型与系统设置
            </button>
          </div>
        </div>
        {kbTab !== 'settings' && (
          <div className="row gap8">
            <button className="btn solid sm" onClick={() => setModal({ type: 'folderScan' })}>
              <FolderSearch size={14} /> 挂载本地目录并编目
            </button>
          </div>
        )}
      </div>

      {/* Tab 1: 目录挂载与关联（含两阶段整理工作流 + 四列资料引用关联图） */}
      {kbTab === 'sources' && (
        <div className="stack gap14">
          <div className="notice blue between wrap">
            <span className="flex1" style={{ minWidth: 'min(360px, 100%)' }}>
              <strong>两阶段自动归纳工作流（零碎片逐条确认）：</strong>
              挂载目录先做智能编目与降噪分级，勾选关键文档后由模型工作流<strong>自动归纳直接入库</strong>；仅在发现新旧口径冲突时才推送至「知识冲突裁决」由你人工拍板。
            </span>
            <button className="btn solid sm" onClick={() => setModal({ type: 'folderScan' })}>
              <FolderSearch size={14} /> 添加本地目录
            </button>
          </div>

          {sources.map((s) => (
            <div key={s.id} className="card card-pad between wrap">
              <div className="col gap6 flex1 kb-source-info">
                <div className="row wrap gap8">
                  <div className="row" style={{ minWidth: 0 }}>
                    <FolderSearch size={17} style={{ color: 'var(--brand-text)', flexShrink: 0 }} />
                    <strong className="ellipsis" title={s.name} style={{ fontSize: 14.5 }}>
                      {s.name}
                    </strong>
                  </div>
                  <span className={`pill ${tierColor(s.tier)}`}>{TIER_LABELS[s.tier]}</span>
                  <span className="pill green">
                    {s.watchMode === 'realtime'
                      ? '实时监听变更'
                      : s.watchMode === 'scheduled'
                        ? '定时同步'
                        : '手动触发'}
                  </span>
                  {s.recursive && <span className="pill">含子目录</span>}
                </div>
                <div className="mono subtle" title={s.rootPath}>{s.rootPath}</div>
                <div className="row wrap gap6">
                  <span className="pill">Word {s.stats.docx}</span>
                  <span className="pill">Excel {s.stats.xlsx}</span>
                  <span className="pill">PDF {s.stats.pdf}</span>
                  <span className="pill">MD {s.stats.md}</span>
                  <span className="pill">TXT {s.stats.txt}</span>
                  {s.stats.code > 0 && <span className="pill cyan">源码 {s.stats.code}</span>}
                  <span className="subtle" title={s.excludeRules}>排除：{s.excludeRules}</span>
                </div>
              </div>
              <div className="row wrap gap6">
                <button
                  className="btn solid sm"
                  onClick={() => setModal({ type: 'curateSource', sourceId: s.id })}
                >
                  <Sparkles size={13} /> 整理与提炼工作流
                </button>
                <button className="btn sm" onClick={() => syncSource(s.id)}>
                  <RefreshCw size={13} /> 刷新目录编目
                </button>
                <button className="btn danger sm" onClick={() => removeSource(s.id)}>
                  <Trash2 size={13} /> 移除挂载
                </button>
              </div>
            </div>
          ))}
          {sources.length === 0 && (
            <div className="card card-pad subtle">
              尚未挂载本地目录，点击右上角「挂载本地目录并编目」开始。
            </div>
          )}

          {/* Key Documents Hub (Blueprints, Specs, Detailed Designs, Plans, Minutes) */}
          {sources.length > 0 && (
            <KeyDocsPanel title="已定位关键项目文档（蓝图 / 需求 / 设计 / 计划）" />
          )}

          {/* V0.3 4-Column Interactive Knowledge Linkage Graph */}
          <div className="card card-pad stack gap12">
            <div className="col gap4">
              <div className="between wrap">
                <h3 style={{ fontSize: 14 }}>资料引用关联图</h3>
                <span className="subtle">单击节点查看上下游引用，双击交付物打开工作室</span>
              </div>
              <div className="subtle ellipsis" title={linkageTopology.activeNode?.title}>
                {linkageTopology.activeNode
                  ? `当前聚焦：${linkageTopology.activeNode.title}`
                  : '挂载目录并提炼卡片或生成交付物后，这里会显示它们之间的引用关系。'}
              </div>
            </div>
            <div className="link-flow">
              {renderLinkColumn('① 挂载的本地目录', linkageTopology.col1)}
              {renderLinkColumn('② 三层知识卡片', linkageTopology.col2)}
              {renderLinkColumn('③ 引用过的交付物', linkageTopology.col3)}
              {renderLinkColumn('④ 关联计划任务', linkageTopology.col4)}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: 三层知识卡片（含待确认项确认结论 / 转待办 / 编辑 / 归档 / 沉淀） */}
      {kbTab === 'cards' && (
        <div className="stack gap12">
          <div className="row wrap gap10">
            <div className="tabs">
              {(
                [
                  ['all', '全部'],
                  ['personal', '个人通用层'],
                  ['product', '产品标准层'],
                  ['project', '项目客户层']
                ] as const
              ).map(([k, label]) => (
                <button key={k} className={tierFilter === k ? 'on' : ''} onClick={() => setTierFilter(k)}>
                  {label}
                </button>
              ))}
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
              style={{ maxWidth: 150 }}
            >
              <option value="all">全部卡片类型</option>
              {(
                [
                  '业务规则',
                  '功能能力',
                  '接口与数据',
                  '关键决策',
                  '案例经验',
                  '待确认项',
                  '术语与口径',
                  '项目状态'
                ] as const
              ).map((tp) => (
                <option key={tp} value={tp}>
                  {tp}
                </option>
              ))}
            </select>
            {pendingConfirmCount > 0 && (
              <button
                className={`btn sm ${typeFilter === '待确认项' ? 'solid' : 'soft'}`}
                onClick={() => setTypeFilter(typeFilter === '待确认项' ? 'all' : '待确认项')}
              >
                <CheckCircle2 size={13} /> 仅看待确认项 ({pendingConfirmCount})
              </button>
            )}
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="检索标题、正文或文件出处…"
              style={{ maxWidth: 260 }}
            />
          </div>

          {/* Batch selection & operations toolbar */}
          {filteredCards.length > 0 && (
            <div
              className="card card-pad between wrap gap8"
              style={{ padding: '10px 14px' }}
            >
              <div className="row wrap gap6">
                <button
                  className="btn ghost xs"
                  onClick={() => {
                    if (selectedCardIds.size === filteredCards.length) {
                      setSelectedCardIds(new Set())
                    } else {
                      setSelectedCardIds(new Set(filteredCards.map((c) => c.id)))
                    }
                  }}
                >
                  {selectedCardIds.size === filteredCards.length
                    ? '取消全选'
                    : `全选当前 (${filteredCards.length})`}
                </button>
                {pendingConfirmCount > 0 && (
                  <button
                    className="btn ghost xs"
                    onClick={() =>
                      setSelectedCardIds(
                        new Set(
                          filteredCards
                            .filter((c) => c.cardType === '待确认项')
                            .map((c) => c.id)
                        )
                      )
                    }
                  >
                    仅选待确认项 ({filteredCards.filter((c) => c.cardType === '待确认项').length})
                  </button>
                )}
                {selectedCardIds.size > 0 && (
                  <button
                    className="btn ghost xs"
                    onClick={() => setSelectedCardIds(new Set())}
                  >
                    清空勾选
                  </button>
                )}
                <span className="subtle">
                  已选 <strong>{selectedCardIds.size}</strong> 张卡片
                </span>
              </div>
              <div className="row wrap gap6">
                <button
                  className="btn solid xs"
                  disabled={selectedCardIds.size === 0}
                  onClick={() => {
                    const ids = Array.from(selectedCardIds)
                    setSelectedCardIds(new Set())
                    setModal({ type: 'batchConfirmCards', cardIds: ids })
                  }}
                >
                  <CheckCircle2 size={12} /> 批量确认结论 ({selectedCardIds.size})
                </button>
                <button
                  className="btn soft xs"
                  disabled={selectedCardIds.size === 0}
                  onClick={batchSelectedCardsToTodo}
                >
                  <ListTodo size={12} /> 批量转待办 ({selectedCardIds.size})
                </button>
                <button
                  className="btn danger xs"
                  disabled={selectedCardIds.size === 0}
                  onClick={batchArchiveSelectedCards}
                >
                  <Archive size={12} /> 批量归档 ({selectedCardIds.size})
                </button>
              </div>
            </div>
          )}

          <div className="card">
            {filteredCards.map((c) => {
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
                  <div className="col flex1 gap4">
                    <div className="row wrap gap6">
                      <span className={`pill ${tierColor(c.tier)}`}>{TIER_LABELS[c.tier]}</span>
                      <span className={`pill ${isPendingConfirm ? 'amber' : ''}`}>{c.cardType}</span>
                      <strong>{c.title}</strong>
                      {c.projectId && (
                        <span className="subtle">
                          · {projects.find((p) => p.id === c.projectId)?.name || ''}
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 12.5,
                        color: 'var(--text-2)',
                        lineHeight: 1.6,
                        whiteSpace: 'pre-wrap'
                      }}
                    >
                      {c.content}
                    </div>
                    <div className="row wrap gap10 subtle">
                      <span className="mono">出处：{c.originLabel}</span>
                      <span>版本：{c.versionLabel}</span>
                      <span>被引用 {c.usedCount} 次</span>
                    </div>
                  </div>
                  <div className="row wrap gap6" style={{ justifyContent: 'flex-end', maxWidth: 330 }}>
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
                    {c.tier === 'project' && (
                      <button
                        className="btn purple xs"
                        onClick={() => setModal({ type: 'promote', cardId: c.id })}
                      >
                        <Shield size={12} /> 沉淀至个人层
                      </button>
                    )}
                    <button
                      className="btn ghost xs"
                      onClick={() => archiveCard(c.id)}
                      title="归档（不再参与新检索）"
                    >
                      <Archive size={12} /> 归档
                    </button>
                  </div>
                </div>
              )
            })}
            {filteredCards.length === 0 && (
              <div className="card-pad subtle">
                暂无匹配的知识卡片。可前往「目录挂载与关联 → 整理与提炼工作流」精选关键文档提炼。
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: 知识冲突裁决（仅冲突需人工介入，碎片知识已由模型自动归纳直接入库） */}
      {kbTab === 'review' && (
        <div className="stack gap14">
          <div className="notice blue">
            <strong>治理原则：</strong>
            普通知识与摘要由模型工作流<strong>自动归纳直接入库</strong>，无需逐条人工确认；只有当新文档与已有知识出现<strong>规则/口径冲突</strong>时，才在此拦截等待你人工裁决。
          </div>

          <div className="card card-pad stack gap12">
            <div className="between wrap">
              <div>
                <h3 style={{ fontSize: 14.5 }}>待人工裁决的口径冲突（{conflicts.length}）</h3>
                <span className="subtle">严禁默默覆盖旧结论，请逐条选择「以新版替代 / 并存备注条件 / 转待办跟进」</span>
              </div>
            </div>
            <div className="stack gap10">
              {conflicts.map((cf) => (
                <div key={cf.id} className="sub-panel stack gap8">
                  <div className="row wrap gap6">
                    <span className="pill red">口径冲突 · 需决策</span>
                    <strong>{cf.businessObject}</strong>
                    <span className="subtle">
                      {projects.find((p) => p.id === cf.projectId)?.name || ''}
                    </span>
                  </div>
                  <div className="grid2">
                    <div className="notice stack gap4">
                      <strong>已有旧版（当前生效）</strong>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{cf.oldCard?.content}</div>
                      <span className="mono subtle">{cf.oldCard?.originLabel}</span>
                    </div>
                    <div className="notice blue stack gap4">
                      <strong>最新归纳发现（候选新版）</strong>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{cf.newCard?.content}</div>
                      <span className="mono subtle">{cf.newCard?.originLabel}</span>
                    </div>
                  </div>
                  <div className="notice amber">
                    <strong>AI 裁决建议：</strong>
                    {cf.aiAdvice}
                  </div>
                  <div className="row wrap gap8">
                    <button className="btn solid sm" onClick={() => resolveConflict(cf.id, 'replace')}>
                      以新版替代并归档旧版
                    </button>
                    <button className="btn soft sm" onClick={() => resolveConflict(cf.id, 'coexist')}>
                      并存并备注适用条件
                    </button>
                    <button className="btn sm" onClick={() => resolveConflict(cf.id, 'todo')}>
                      暂不裁决，转为项目待办
                    </button>
                  </div>
                </div>
              ))}
              {conflicts.length === 0 && (
                <div className="notice green">
                  当前没有待裁决的知识口径冲突！所有无冲突知识已由模型工作流自动归纳入「三层知识卡片」。
                </div>
              )}
            </div>
          </div>

          {/* Quiet 1-click cleanup ONLY if legacy pre-upgrade pending_review items still exist */}
          {legacyQueue.length > 0 && (
            <div className="card card-pad between wrap gap10">
              <div className="col gap4">
                <strong>发现 {legacyQueue.length} 条旧版遗留待复核队列项</strong>
                <span className="subtle">
                  新版工作流已取消逐条人工复核，你可以一键全部自动归纳入库，或一键清空旧队列。
                </span>
              </div>
              <div className="row wrap gap8">
                <button
                  className="btn danger sm"
                  onClick={async () => {
                    const res = await invoke<{ rejected: number }>(
                      IPC_CHANNELS.KB_BATCH_REJECT_QUEUE,
                      { ids: legacyQueue.map((q) => q.id) }
                    )
                    if (res) {
                      await bootstrap()
                      toast(`已清空 ${res.rejected} 条旧版遗留队列项`)
                    }
                  }}
                >
                  <Trash2 size={13} /> 一键清空旧队列
                </button>
                <button
                  className="btn solid sm"
                  onClick={async () => {
                    const res = await invoke<{ approved: number }>(
                      IPC_CHANNELS.KB_BATCH_APPROVE_QUEUE,
                      { ids: legacyQueue.map((q) => q.id) }
                    )
                    if (res) {
                      await bootstrap()
                      toast(`已将 ${res.approved} 条旧队列项自动归纳入库`)
                    }
                  }}
                >
                  <Check size={13} /> 一键全部归纳入库 ({legacyQueue.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: 个人档案与习惯 */}
      {kbTab === 'profile' && (
        <div className="grid2" style={{ alignItems: 'start' }}>
          <div className="card card-pad stack gap12">
            <div className="between">
              <h3 style={{ fontSize: 14 }}>自动汇总 · 个人档案与脱敏经验库</h3>
              <span className="pill purple">个人通用层沉淀</span>
            </div>
            <div className="grid2">
              <div className="sub-panel">
                <span className="subtle">累计沉淀个人脱敏卡片</span>
                <strong style={{ fontSize: 22, color: 'var(--brand-text)' }}>
                  {personalProfile?.personalCardCount ?? personalCards.length} 张
                </strong>
              </div>
              <div className="sub-panel">
                <span className="subtle">覆盖六要素模板</span>
                <strong style={{ fontSize: 22, color: 'var(--green-text)' }}>
                  {personalProfile?.deliverableTypeCount ?? 0} 类
                </strong>
              </div>
            </div>
            <div className="notice">
              <strong>已沉淀知识类别：</strong>
              {personalProfile && personalProfile.domains.length > 0
                ? personalProfile.domains.join(' · ')
                : '暂无沉淀，扫描个人目录或将项目卡片脱敏晋升后自动汇总'}
            </div>
            {personalProfile && personalProfile.benchmarks.length > 0 && (
              <div className="tbl-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>个人经验主题</th>
                      <th>版本</th>
                      <th>出处</th>
                    </tr>
                  </thead>
                  <tbody>
                    {personalProfile.benchmarks.map((b, i) => (
                      <tr key={i}>
                        <td>
                          <strong>{b.workType}</strong>
                        </td>
                        <td>{b.effortRange}</td>
                        <td className="mono subtle">{b.riskRange}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card card-pad stack gap12">
            <div>
              <h3 style={{ fontSize: 14 }}>我的写作与整理习惯（自动带入创作）</h3>
              <span className="subtle">也可在底部悬浮 AI 命令栏直接输入「记住：…」快速沉淀</span>
            </div>
            <div className="row gap6">
              <input
                type="text"
                value={newHabitText}
                onChange={(e) => setNewHabitText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && savePersonalHabit()}
                placeholder="例如：写需求文档时每条功能必须附带验收标准与异常边界…"
              />
              <button className="btn solid sm" disabled={addingHabit} onClick={savePersonalHabit}>
                <Plus size={13} /> 添加
              </button>
            </div>
            <div className="stack gap8">
              {personalCards.map((c) => (
                <div key={c.id} className="sub-panel">
                  <div className="between">
                    <span className="pill purple">{c.cardType}</span>
                    <span className="subtle">{c.originLabel}</span>
                  </div>
                  <strong style={{ fontSize: 12.5 }}>{c.title}</strong>
                  <div style={{ fontSize: 12.5, color: 'var(--text-2)', whiteSpace: 'pre-wrap' }}>
                    {c.content}
                  </div>
                </div>
              ))}
              {personalCards.length === 0 && (
                <div className="notice">
                  暂无个人写作习惯或脱敏案例。在上方添加一条习惯，或在底部命令栏输入「记住：…」即可持久化保存。
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: 模型与系统设置 */}
      {kbTab === 'settings' && <SettingsPage embedded />}
    </div>
  )
}

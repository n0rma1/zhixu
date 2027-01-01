import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Layers,
  LayoutTemplate,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sparkles,
  Unlink,
  X
} from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { unbindConfirmTitle } from '@shared/source-actions'
import { TIER_LABELS } from '@shared/constants/playbooks'
import type {
  CatalogedFile,
  DocumentPreviewPayload,
  FileDocRole,
  ExtractionReport,
  KnowledgeCardType,
  Template
} from '@shared/types/domain'
import { CancelJobButton } from './CancelJobButton'
import { jobPercent, isActive, useRunningJob, useSourceJobs } from '../stores/sourceJobs'
import { useAppStore } from '../stores/appStore'
import { useArchive } from '../stores/archive'
import { DocumentViewer } from './DocumentViewer'
import { DocRoleConfirmModal, DocRoleInlineActions, useDocRoleMutator } from './DocRoleActions'

export const KnowledgeModals: React.FC = () => {
  const { modal } = useAppStore()
  if (modal.type === 'curateSource') return <CurateSourceModal sourceId={modal.sourceId} />
  if (modal.type === 'unbindToMixed') return <UnbindToMixedModal sourceId={modal.sourceId} />
  if (modal.type === 'confirmCard') return <ConfirmCardModal cardId={modal.cardId} />
  if (modal.type === 'batchConfirmCards') return <BatchConfirmCardsModal cardIds={modal.cardIds} />
  if (modal.type === 'editCard') return <EditCardModal cardId={modal.cardId} />
  if (modal.type === 'docViewer') return <DocViewerModal rawFileId={modal.rawFileId} anchor={modal.anchor} />
  return null
}

const roleBadge = (role: FileDocRole) =>
  role === 'key'
    ? { cls: 'blue', label: '核心关键文档' }
    : role === 'reference'
      ? { cls: '', label: '辅助参考' }
      : { cls: 'amber', label: '原始数据/噪音' }

const CurateSourceModal: React.FC<{ sourceId: string }> = ({ sourceId }) => {
  const {
    sources,
    openProject,
    modal,
    closeModal,
    setPage,
    setKbTab,
    invoke,
    bootstrap,
    toast
  } = useAppStore()
  const source = sources.find((s) => s.id === sourceId)
  const runningHere = useRunningJob(sourceId)
  const showPanel = useSourceJobs(s => s.showPanel)

  const [files, setFiles] = useState<CatalogedFile[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [resyncing, setResyncing] = useState(false)
  const [roleFilter, setRoleFilter] = useState<'all' | 'project' | FileDocRole>('key')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [useLlm, setUseLlm] = useState(true)
  const [curating, setCurating] = useState(false)
  const [presyncing, setPresyncing] = useState(false)

  const loadFiles = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await window.zhixu.invoke<CatalogedFile[]>(IPC_CHANNELS.SOURCE_LIST_FILES, {
        sourceId
      })
      if (!res.ok) {
        setFiles([])
        setLoadError(res.message)
        setLoading(false)
        return
      }
      const items = res.data || []
      setFiles(items)
      // Pre-select ONLY uncurated 'key' documents (capped at 25 initially for crisp curation).
      // Manually dismissed (noise-locked) rows never enter this default selection.
      const initialKey = items.filter((f) => !f.projectReference && f.docRole === 'key' && !f.curated && f.parseStatus === 'parsed').slice(0, 25)
      if (initialKey.length > 0) {
        setSelectedIds(new Set(initialKey.map((f) => f.id)))
        setRoleFilter('key')
      } else {
        const keyAll = items.filter((f) => !f.projectReference && f.docRole === 'key')
        setSelectedIds(new Set(keyAll.slice(0, 20).map((f) => f.id)))
        setRoleFilter(keyAll.length > 0 ? 'key' : 'reference')
      }
    } catch (err) {
      setFiles([])
      setLoadError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadFiles()
    // Include jobs started elsewhere or restored after reloading the window
    // (silent 0-token scans included — they never appear in the visible queue).
    return useSourceJobs.subscribe(({ jobs, silent }, previous) => {
      const ended = [...jobs, ...silent].find(j =>
        j.sourceId === sourceId && ['cancelled', 'failed', 'done'].includes(j.status))
      if (ended && ![...previous.jobs, ...previous.silent].includes(ended)) void loadFiles()
    })
  }, [sourceId])

  // 打开弹窗时先静默做一次 0 Token 本地增量编目（强制 useLlm:false，绝不静默调用大模型）。
  // 静默扫描不进任务队列，结束后在这里直接刷新文件清单（不再依赖队列订阅）。
  useEffect(() => {
    const jobs = useSourceJobs.getState()
    if ([...jobs.jobs, ...jobs.silent].some(j => j.sourceId === sourceId && isActive(j))) return
    let cancelled = false
    setPresyncing(true)
    window.zhixu
      .invoke(IPC_CHANNELS.SOURCE_SYNC_NOW, { id: sourceId, extractMode: 'catalog_only', useLlm: false })
      .catch(() => {})
      .finally(() => {
        if (cancelled) return
        setPresyncing(false)
        void loadFiles()
      })
    return () => {
      cancelled = true
    }
  }, [sourceId])

  const triggerResync = async () => {
    setResyncing(true)
    const res = await invoke<{
      report: { totalScanned: number; keyFilesCount: number; noiseFilesCount: number }
    }>(IPC_CHANNELS.SOURCE_SYNC_NOW, { id: sourceId, extractMode: 'catalog_only', useLlm: false })
    setResyncing(false)
    if (res) {
      await bootstrap()
      toast(
        `编目已刷新：共 ${res.report.totalScanned} 份，识别 ${res.report.keyFilesCount} 份核心文档`
      )
    }
  }

  const counts = useMemo(() => {
    let key = 0
    let reference = 0
    let noise = 0
    for (const f of files) {
      if (f.projectReference) continue
      if (f.docRole === 'key') key++
      else if (f.docRole === 'noise') noise++
      else reference++
    }
    return { total: files.length, key, reference, noise, projects: files.length - key - reference - noise }
  }, [files])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return files.filter((f) => {
      if (roleFilter !== 'all' && (f.projectReference ? 'project' : f.docRole) !== roleFilter) return false
      if (q && !(f.relPath + f.docReason).toLowerCase().includes(q)) return false
      return true
    })
  }, [files, roleFilter, search])

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectable = filtered.filter(f => !f.projectReference && f.parseStatus === 'parsed')
  const selectFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      selectable.forEach((f) => next.add(f.id))
      return next
    })
  }

  const presentations = files.filter(f => /\.pptx?$/i.test(f.relPath) && !f.projectReference)
  const selectKeyUncurated = () => {
    setSelectedIds(new Set(files.filter((f) => !f.projectReference && f.docRole === 'key' && !f.curated && f.parseStatus === 'parsed').map((f) => f.id)))
  }

  const runCuration = async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0) return toast('请至少勾选 1 份关键文档进行提炼整理')
    setCurating(true)
    const res = await invoke<{
      report: ExtractionReport
    }>(IPC_CHANNELS.SOURCE_CURATE_FILES, {
      sourceId,
      rawFileIds: ids,
      useLlm
    })
    setCurating(false)
    if (res) {
      await bootstrap()
      if (useAppStore.getState().modal !== modal) return
      closeModal()
      setKbTab(res.report.detectedConflicts > 0 ? 'review' : 'cards')
      setPage('kb')
      useAppStore.setState({ extractionReport: res.report })
      if (res.report.lastLlmError) toast('部分文档已回退到本地摘要 · ' + res.report.lastLlmError.slice(0, 60))
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>整理与提炼 · {source?.name || '本地目录'}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>

        <div className="m-body stack">
          {runningHere && (
            <div className="notice amber stack gap6">
              <div className="between wrap">
                <strong>
                  {runningHere.jobType === 'card_extract' ? 'AI 知识整理提炼中' : '目录分级编目中'}
                  {runningHere.total > 0 && ` · 第 ${runningHere.current} / ${runningHere.total} 份`}
                </strong>
                <button type="button" className="btn ghost xs" onClick={() => {
                  closeModal()
                  showPanel(runningHere.jobId)
                }}>收起并查看后台日志</button>
              </div>
              <div className="progress"><i style={{ width: jobPercent(runningHere) + '%' }} /></div>
              <div className="mono subtle ellipsis">当前处理　{runningHere.file}</div>
            </div>
          )}

          <div className="notice blue">
            <strong>提炼前检查来源，入库前比对内容。</strong>
            目录已编目共 <strong>{counts.total}</strong> 份文件，识别出{' '}
            <strong>{counts.key} 份核心关键文档</strong>，并默认过滤{' '}
            <strong>{counts.noise} 份原始数据表 / 录屏链接 / 备份等低价值文件</strong>
            。同一空间内，相同文件复用提炼结果，正文与适用条件相同的知识只关联来源。规则冲突提交裁决。
            {counts.projects > 0 && <div><strong>项目引用 {counts.projects} 份</strong> · 实施资料仅供查阅，全选也不会提取为产品知识。</div>}
          </div>

          <div className="between wrap gap8">
            <div className="tabs">
              <button className={roleFilter === 'key' ? 'on' : ''} onClick={() => setRoleFilter('key')}>
                核心关键文档 ({counts.key})
              </button>
              <button className={roleFilter === 'reference' ? 'on' : ''} onClick={() => setRoleFilter('reference')}>
                辅助参考 ({counts.reference})
              </button>
              <button className={roleFilter === 'noise' ? 'on' : ''} onClick={() => setRoleFilter('noise')}>
                已过滤低价值 ({counts.noise})
              </button>
              {counts.projects > 0 && <button className={roleFilter === 'project' ? 'on' : ''} onClick={() => setRoleFilter('project')}>
                项目引用 ({counts.projects})
              </button>}
              <button className={roleFilter === 'all' ? 'on' : ''} onClick={() => setRoleFilter('all')}>
                全部 ({counts.total})
              </button>
            </div>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="按文件名或路径筛选…"
              style={{ maxWidth: 220, padding: '4px 8px', fontSize: 12.5 }}
            />
          </div>

          <div className="between wrap gap8">
            <div className="row wrap gap6">
              {!!presentations.length && <button className="btn soft xs" onClick={() => {
                setSearch('.ppt')
                setRoleFilter('all')
                setSelectedIds(new Set(presentations.filter(f => !f.curated && f.docRole === 'key' && f.parseStatus === 'parsed').map(f => f.id)))
              }}>查看 PPT（{presentations.length}）并选中未整理关键稿</button>}
              <button className="btn soft xs" onClick={selectKeyUncurated}>
                <Filter size={11} /> 仅选未整理的关键文档
              </button>
              <button className="btn ghost xs" onClick={selectFiltered} disabled={!selectable.length}>
                全选当前列表 ({selectable.length})
              </button>
              <button className="btn ghost xs" onClick={() => setSelectedIds(new Set())}>
                清空勾选
              </button>
            </div>
            <label className="row gap6" style={{ fontSize: 12.5 }}>
              <input type="checkbox" checked={useLlm} onChange={(e) => setUseLlm(e.target.checked)} />
              调用当前大模型深度整理提炼（离线时自动降级本地结构化摘要）
            </label>
          </div>

          <div className="card" style={{ maxHeight: 360, overflowY: 'auto' }}>
            {loading ? (
              <div className="card-pad subtle">正在读取目录编目清单…</div>
            ) : loadError ? (
              <div className="card-pad stack gap8">
                <div className="notice red">
                  <strong>读取目录编目失败：</strong>
                  {loadError}
                  {loadError.includes('未授权') && (
                    <div style={{ marginTop: 6 }}>
                      检测到桌面端后台进程仍是旧版本（前端页面热更新了，但旧 Electron 进程未彻底退出）。请先按{' '}
                      <strong>⌘Q 彻底退出当前应用</strong>，再重新双击 <code>start.command</code> 启动即可恢复。
                    </div>
                  )}
                </div>
                <div>
                  <button className="btn sm" onClick={loadFiles}>
                    <RefreshCw size={12} /> 重试读取
                  </button>
                </div>
              </div>
            ) : counts.total === 0 ? (
              <div className="card-pad between wrap gap8">
                <span className="subtle">
                  当前目录尚未完成新版分级编目（0 份记录），点击右侧按钮刷新编目即可加载文件清单。
                </span>
                <button className="btn solid sm" disabled={resyncing || curating || !!runningHere} onClick={triggerResync}>
                  <RefreshCw size={13} /> {resyncing ? '正在刷新编目…' : '立即刷新目录编目'}
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="card-pad subtle">当前分类下暂无文件，请切换上方分类标签查看。</div>
            ) : (
              filtered.map((f) => {
                if (f.projectReference) {
                  const { name, projectId } = f.projectReference
                  return <div className="lrow" key={f.id}>
                    <FileText size={14}/>
                    <div className="col flex1 gap4" style={{ minWidth: 0 }}>
                      <strong className="ellipsis" title={f.relPath}>{f.relPath}</strong>
                      <span className="subtle">项目引用 · {name} · 不提取到产品层</span>
                    </div>
                    {projectId && <button className="btn soft xs" onClick={() => { closeModal(); openProject(projectId) }}>进入项目</button>}
                    <button className="btn ghost xs" onClick={() => invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: f.absPath })}>定位原件</button>
                  </div>
                }
                const badge = roleBadge(f.docRole)
                const checked = selectedIds.has(f.id)
                return (
                  <div
                    key={f.id}
                    className="lrow"
                    style={{ cursor: f.parseStatus === 'parsed' ? 'pointer' : 'default', background: checked ? 'var(--brand-soft)' : undefined }}
                    onClick={() => f.parseStatus === 'parsed' && toggleOne(f.id)}
                  >
                    <input
                      type="checkbox"
                      disabled={f.parseStatus !== 'parsed'}
                      checked={checked}
                      onChange={() => {}}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleOne(f.id)
                      }}
                    />
                    <FileText size={14} style={{ flexShrink: 0, color: 'var(--text-3)' }} />
                    <div className="col flex1 gap4">
                      <div className="row wrap gap6">
                        <strong className="ellipsis" style={{ maxWidth: 460 }}>
                          {f.relPath}
                        </strong>
                        <span className={`pill ${badge.cls}`}>{badge.label}</span>
                        {f.docRoleLocked && <span className="pill cyan">人工锁定</span>}
                        <span className="subtle">价值分 {f.importanceScore}</span>
                        {f.curated && <span className="pill green">已整理 ({f.cardCount}卡)</span>}
                      </div>
                      <span className="subtle">{f.docReason}</span>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div className="m-foot">
          <span className="subtle" style={{ marginRight: 'auto' }}>
            {presyncing && <span>正在同步最新文件… · </span>}
            已勾选 <strong>{selectedIds.size}</strong> 份文档进行提炼整理
          </span>
          <button className="btn" onClick={closeModal}>
            {curating || resyncing || runningHere ? '后台继续运行' : '稍后整理'}
          </button>
          {runningHere ? <CancelJobButton job={runningHere} /> :
            <button className="btn solid" disabled={resyncing || curating || selectedIds.size === 0}
              onClick={runCuration}>
              <Sparkles size={14} /> {curating ? '正在提炼…' : `开始 AI 整理提炼 (${selectedIds.size} 份)`}
            </button>}
        </div>
      </div>
    </div>
  )
}

/** 「解绑原空间并更新为混合目录」应用内确认弹窗（替代原生 confirm，兼容浅色 / 暗色主题）。 */
const UnbindToMixedModal: React.FC<{ sourceId: string }> = ({ sourceId }) => {
  const { sources, closeModal, toast } = useAppStore()
  const source = sources.find((s) => s.id === sourceId)
  const [confirming, setConfirming] = useState(false)

  if (!source) return null

  const confirm = () => {
    setConfirming(true)
    toast('已解绑原空间，正在切换为混合目录的「整理与提炼」视图…')
    useArchive.getState().open(sourceId, { action: 'enable', useAi: false })
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>{unbindConfirmTitle(source.tier)}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice amber">
            即将把目录 <strong>{source.name}</strong> 从「{TIER_LABELS[source.tier]}」单一空间绑定切换为混合目录：
          </div>
          <ul className="stack gap8" style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
            <li>
              不会移动或修改磁盘上的任何原文件；已有知识卡片保持原有空间归属不变，历史交付物引用快照保持完好。
            </li>
            <li>
              转换后目录入口变为「整理与提炼」：新文件将按目录分组给出归属或舍弃建议，确认归属后即可提炼知识卡片（首次分析仅用本机规则，可在设置中启用模型）。
            </li>
            <li>
              当前版本暂不支持一键切回单一空间绑定；如需恢复，可在「⋯」更多菜单中移除挂载后重新按原空间类型挂载目录。
            </li>
          </ul>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" disabled={confirming} onClick={confirm}>
            <Unlink size={14} /> {confirming ? '正在切换…' : '确认解绑并进入「整理与提炼」'}
          </button>
        </div>
      </div>
    </div>
  )
}

const ConfirmCardModal: React.FC<{ cardId: string }> = ({ cardId }) => {
  const { cards, closeModal, invoke, bootstrap, toast } = useAppStore()
  const card = cards.find((c) => c.id === cardId)
  const [title, setTitle] = useState(card?.title || '')
  const [resolution, setResolution] = useState('')
  const [targetType, setTargetType] = useState<KnowledgeCardType>('关键决策')
  const [confirmer, setConfirmer] = useState('')
  const [saving, setSaving] = useState(false)

  if (!card) return null

  const submit = async () => {
    if (!resolution.trim()) return toast('请填写确认后的结论或处理口径')
    setSaving(true)
    const updated = await invoke(IPC_CHANNELS.KB_CONFIRM_CARD, {
      id: card.id,
      title: title.trim() || card.title,
      resolution: resolution.trim(),
      targetType,
      confirmer: confirmer.trim()
    })
    setSaving(false)
    if (updated) {
      await bootstrap()
      closeModal()
      toast(`已确认并升级为「${targetType}」知识卡片`)
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>确认待确认项 · 转为正式可引用结论</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice amber stack gap4">
            <span className="subtle">原待确认内容（出处：{card.originLabel}）</span>
            <strong>{card.title}</strong>
            <div style={{ whiteSpace: 'pre-wrap' }}>{card.content}</div>
          </div>

          <label className="field">
            <span>确认后卡片标题</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>

          <div className="grid2">
            <label className="field">
              <span>确认后归类为 *</span>
              <select value={targetType} onChange={(e) => setTargetType(e.target.value as KnowledgeCardType)}>
                <option value="关键决策">关键决策</option>
                <option value="业务规则">业务规则</option>
                <option value="功能能力">功能能力</option>
                <option value="接口与数据">接口与数据</option>
                <option value="术语与口径">术语与口径</option>
                <option value="项目状态">项目状态</option>
              </select>
            </label>
            <label className="field">
              <span>确认人 / 评审依据（选填）</span>
              <input
                type="text"
                value={confirmer}
                onChange={(e) => setConfirmer(e.target.value)}
                placeholder="例如：需求评审会 / 客户业务负责人"
              />
            </label>
          </div>

          <label className="field">
            <span>最终确认结论 *</span>
            <textarea
              rows={4}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="写明已拍板的明确结论、生效条件与例外边界，确认后将自动附加日期戳并升级为正式知识…"
            />
          </label>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" disabled={saving} onClick={submit}>
            <CheckCircle2 size={14} /> {saving ? '保存中…' : '确认结论并升级卡片'}
          </button>
        </div>
      </div>
    </div>
  )
}

const BatchConfirmCardsModal: React.FC<{ cardIds: string[] }> = ({ cardIds }) => {
  const { cards, closeModal, invoke, bootstrap, toast } = useAppStore()
  const targets = cards.filter((c) => cardIds.includes(c.id))
  const [targetType, setTargetType] = useState<KnowledgeCardType>('关键决策')
  const [confirmer, setConfirmer] = useState('')
  const [resolution, setResolution] = useState('')
  const [saving, setSaving] = useState(false)

  if (targets.length === 0) return null

  const submit = async () => {
    setSaving(true)
    const res = await invoke<{ confirmed: number }>(IPC_CHANNELS.KB_BATCH_CONFIRM_CARDS, {
      ids: targets.map((c) => c.id),
      targetType,
      confirmer: confirmer.trim(),
      resolution: resolution.trim()
    })
    setSaving(false)
    if (res) {
      await bootstrap()
      closeModal()
      toast(`已批量确认 ${res.confirmed} 张知识卡片并归类为「${targetType}」`)
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>批量确认知识结论（已选 {targets.length} 张）</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice blue">
            将对已选的 <strong>{targets.length}</strong> 张卡片统一标记为正式确认版本（附加日期戳与结论备注）：
            <div className="row wrap gap4" style={{ marginTop: 6 }}>
              {targets.slice(0, 6).map((c) => (
                <span key={c.id} className="pill">
                  {c.title}
                </span>
              ))}
              {targets.length > 6 && <span className="subtle">等共 {targets.length} 张</span>}
            </div>
          </div>

          <div className="grid2">
            <label className="field">
              <span>统一归类为 *</span>
              <select
                value={targetType}
                onChange={(e) => setTargetType(e.target.value as KnowledgeCardType)}
              >
                <option value="关键决策">关键决策</option>
                <option value="业务规则">业务规则</option>
                <option value="功能能力">功能能力</option>
                <option value="接口与数据">接口与数据</option>
                <option value="术语与口径">术语与口径</option>
                <option value="项目状态">项目状态</option>
              </select>
            </label>
            <label className="field">
              <span>确认人 / 评审依据（选填）</span>
              <input
                type="text"
                value={confirmer}
                onChange={(e) => setConfirmer(e.target.value)}
                placeholder="例如：项目周例会 / 业务负责人确认"
              />
            </label>
          </div>

          <label className="field">
            <span>统一确认结论说明（选填，留空则仅标记已确认状态）</span>
            <textarea
              rows={3}
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              placeholder="例如：已在 12/30 需求评审会上拍板通过，作为正式交付基线执行…"
            />
          </label>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" disabled={saving} onClick={submit}>
            <CheckCircle2 size={14} />{' '}
            {saving ? '批量确认中…' : `确认并升级所选 ${targets.length} 张卡片`}
          </button>
        </div>
      </div>
    </div>
  )
}

const EditCardModal: React.FC<{ cardId: string }> = ({ cardId }) => {
  const { cards, queue, closeModal, invoke, bootstrap, toast } = useAppStore()
  const card = cards.find((c) => c.id === cardId) || queue.find((c) => c.id === cardId)
  const [title, setTitle] = useState(card?.title || '')
  const [cardType, setCardType] = useState<KnowledgeCardType>(card?.cardType || '业务规则')
  const [content, setContent] = useState(card?.content || '')
  const [versionLabel, setVersionLabel] = useState(card?.versionLabel || 'V1.0')
  const [applicableCondition, setApplicableCondition] = useState(card?.applicableCondition || '')

  if (!card) return null

  const save = async () => {
    if (!title.trim() || !content.trim()) return toast('标题与正文不能为空')
    await invoke(IPC_CHANNELS.KB_UPDATE_CARD, {
      id: card.id,
      patch: {
        title: title.trim(),
        cardType,
        content: content.trim(),
        versionLabel: versionLabel.trim() || 'V1.0',
        applicableCondition: applicableCondition.trim() || null
      }
    })
    await bootstrap()
    closeModal()
    toast('知识卡片已更新')
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>编辑知识卡片</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <label className="field">
            <span>卡片标题 *</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="grid2">
            <label className="field">
              <span>知识类型</span>
              <select value={cardType} onChange={(e) => setCardType(e.target.value as KnowledgeCardType)}>
                {(
                  [
                    '业务规则',
                    '关键决策',
                    '功能能力',
                    '接口与数据',
                    '案例经验',
                    '术语与口径',
                    '待确认项',
                    '项目状态'
                  ] as const
                ).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>版本 / 状态标记</span>
              <input type="text" value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>正文内容 *</span>
            <textarea rows={6} value={content} onChange={(e) => setContent(e.target.value)} />
          </label>
          <label className="field">
            <span>适用条件 / 边界说明（选填）</span>
            <input
              type="text"
              value={applicableCondition}
              onChange={(e) => setApplicableCondition(e.target.value)}
              placeholder="例如：仅适用 V3.2 及以上版本 / 仅适用特定业务场景"
            />
          </label>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" onClick={save}>
            <Check size={14} /> 保存修改
          </button>
        </div>
      </div>
    </div>
  )
}


const DocViewerModal: React.FC<{ rawFileId: string; anchor?: string }> = ({ rawFileId, anchor }) => {
  const {
    closeModal,
    setModal,
    setFocusDoc,
    setDrawerMode,
    toggleDrawer,
    setPage,
    setKbTab,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const [payload, setPayload] = useState<DocumentPreviewPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [viewMode, setViewMode] = useState<'rich' | 'chunks'>('rich')
  const [expanded, setExpanded] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedChunkIdx, setSelectedChunkIdx] = useState<number | 'all'>('all')
  const [extractingTpl, setExtractingTpl] = useState(false)
  const [curatingDoc, setCuratingDoc] = useState(false)

  const loadPayload = useCallback(() => {
    setLoading(true)
    invoke<DocumentPreviewPayload>(IPC_CHANNELS.SOURCE_GET_FILE_CONTENT, { rawFileId }).then(
      (res) => {
        setPayload(res)
        if (!res?.richPreview || res.richPreview.kind === 'fallback') {
          setViewMode('chunks')
        } else {
          setViewMode('rich')
        }
        setLoading(false)
      }
    )
  }, [rawFileId, invoke])

  useEffect(() => {
    loadPayload()
  }, [loadPayload])

  // Manual role corrections from the reader: refresh the loaded document afterwards.
  const mutator = useDocRoleMutator(() => loadPayload())

  const file = payload?.file
  const docJob = useRunningJob(file?.sourceId)
  const fileName = file ? file.relPath.split('/').pop() || file.relPath : '关键文档'

  const visibleChunks = useMemo(() => {
    if (!payload) return []
    const q = search.trim().toLowerCase()
    return payload.chunks.filter((ch) => {
      if (selectedChunkIdx !== 'all' && ch.chunkIndex !== selectedChunkIdx) return false
      if (q && !(ch.originAnchor + ' ' + ch.content).toLowerCase().includes(q)) return false
      return true
    })
  }, [payload, search, selectedChunkIdx])

  const askAboutThisDoc = () => {
    if (!file) return
    setFocusDoc({
      rawFileId: file.id,
      title: fileName,
      category: file.docCategory || '关键文档'
    })
    closeModal()
    setDrawerMode('qa')
    toggleDrawer(true)
    toast(`已聚焦关键文档《${fileName}》，现在可以直接提问`)
  }

  const extractToTemplate = async () => {
    if (!payload || !file) return
    setExtractingTpl(true)
    const draft = await invoke<Partial<Template>>(IPC_CHANNELS.TEMPLATE_PARSE_SAMPLE, {
      filePath: file.absPath,
      fileName,
      rawText: payload.fullText.slice(0, 14000),
      parseMode: 'induce',
      bindMaster: true
    })
    setExtractingTpl(false)
    if (draft) {
      setModal({ type: 'tplEditor', initialDraft: draft })
      toast(`已从《${fileName}》解析六要素模板草稿，可微调后保存`)
    }
  }

  const curateThisDoc = async () => {
    if (!file) return
    const docModal = useAppStore.getState().modal
    setCuratingDoc(true)
    const res = await invoke<{ report: ExtractionReport }>(
      IPC_CHANNELS.SOURCE_CURATE_FILES,
      {
        sourceId: file.sourceId,
        rawFileIds: [file.id],
        useLlm: true
      }
    )
    setCuratingDoc(false)
    if (res) {
      await bootstrap()
      if (useAppStore.getState().modal !== docModal) return
      closeModal()
      setPage('kb')
      setKbTab(res.report.detectedConflicts ? 'review' : 'cards')
      useAppStore.setState({ extractionReport: res.report })
    }
  }

  const hasRichPreview = Boolean(payload?.richPreview && payload.richPreview.kind !== 'fallback')
  const noiseLocked = Boolean(file && file.docRole === 'noise' && file.docRoleLocked)

  return (
    <>
    <div className="modal-backdrop" onClick={closeModal}>
      <div
        className={`modal-box ${expanded ? 'doc-expanded' : 'xl'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="m-head">
          <div className="row wrap gap8">
            <BookOpen size={17} style={{ color: 'var(--brand-text)' }} />
            <span className="pill blue">{file?.docCategory || '关键文档'}</span>
            {file && file.docRole !== 'key' && file.docRoleLocked && (
              <span className={`pill ${file.docRole === 'noise' ? 'amber' : ''}`}>
                {file.docRole === 'noise' ? '已舍弃' : '非关键'} · 人工锁定
              </span>
            )}
            {file?.docRole === 'key' && file.docRoleLocked && <span className="pill cyan">人工锁定</span>}
            <h2 className="ellipsis" style={{ maxWidth: 540 }}>
              {fileName}
            </h2>
          </div>
          <div className="row gap6">
            {payload && file && !file.projectReference && (
              <DocRoleInlineActions
                docRole={file.docRole}
                docRoleLocked={file.docRoleLocked}
                busy={mutator.busy}
                onMutate={(role) => mutator.mutate([file], role)}
              />
            )}
            {payload && file && (
              <>
                <div className="seg" style={{ height: 28 }}>
                  <button
                    type="button"
                    className={viewMode === 'rich' ? 'active' : ''}
                    disabled={!hasRichPreview}
                    onClick={() => setViewMode('rich')}
                    style={{ height: 24, padding: '0 10px', fontSize: 11.5 }}
                    title={hasRichPreview ? '使用标准格式开源组件展示原文档' : '当前文件无可用原生预览'}
                  >
                    <Eye size={12} /> 原文排版
                  </button>
                  <button
                    type="button"
                    className={viewMode === 'chunks' ? 'active' : ''}
                    onClick={() => setViewMode('chunks')}
                    style={{ height: 24, padding: '0 10px', fontSize: 11.5 }}
                  >
                    <Layers size={12} /> 切片与检索 ({payload.chunks.length})
                  </button>
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() =>
                    invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: file.absPath })
                  }
                  title="用系统默认应用打开原文件"
                >
                  <ExternalLink size={13} /> 本地打开
                </button>
              </>
            )}
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? '恢复标准窗口尺寸' : '全屏大窗阅读'}
            >
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button className="btn ghost sm" onClick={closeModal}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div
          className="m-body"
          style={{ display: 'flex', flexDirection: 'column', gap: 10, overflow: 'hidden' }}
        >
          {loading ? (
            <div className="notice">正在加载文档原件并初始化渲染引擎…</div>
          ) : !payload || !file ? (
            <div className="notice red">无法加载文档内容。请检查原件是否已变动，混合目录请重新扫描并确认文件归属。</div>
          ) : viewMode === 'rich' && payload.richPreview ? (
            <>
              <div className="row between wrap gap6" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                <span className="mono ellipsis">{file.relPath}</span>
                <span>
                  {file.sourceName ? `所属目录：${file.sourceName} · ` : ''}
                  {payload.totalChars.toLocaleString()} 字
                  {file.docReason ? ` · ${file.docReason}` : ''}
                </span>
              </div>
              <DocumentViewer
                preview={payload.richPreview}
                page={Number(anchor?.match(/(?:^|\s)(?:P|第)\s*(\d+)/i)?.[1]) || 1}
                basePath={file.absPath}
              />
            </>
          ) : (
            <>
              {payload.richPreview?.kind === 'fallback' && (
                <div className="notice amber">{payload.richPreview.reason}</div>
              )}
              <div className="notice blue between wrap gap8">
                <div className="col gap4">
                  <span className="mono">{file.relPath}</span>
                  <span className="subtle">
                    共 {payload.chunks.length} 个定位片段 · {payload.totalChars.toLocaleString()} 字
                    {file.sourceName ? ` · 所属目录：${file.sourceName}` : ''}
                    {file.docReason ? ` · 识别依据：${file.docReason}` : ''}
                  </span>
                </div>
                <button
                  className="btn sm"
                  onClick={() => invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: file.absPath })}
                >
                  <ExternalLink size={12} /> 打开本地原文件
                </button>
              </div>

              <div className="between wrap gap8">
                <div className="row wrap gap6">
                  <button
                    type="button"
                    className={`rtag ${selectedChunkIdx === 'all' ? 'active' : ''}`}
                    onClick={() => setSelectedChunkIdx('all')}
                  >
                    全部片段 ({payload.chunks.length})
                  </button>
                  {payload.chunks.slice(0, 10).map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      className={`rtag ${selectedChunkIdx === ch.chunkIndex ? 'active' : ''}`}
                      onClick={() => setSelectedChunkIdx(ch.chunkIndex)}
                    >
                      {ch.originAnchor || `片段 ${ch.chunkIndex + 1}`}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="在本文档内检索关键词…"
                  style={{ maxWidth: 220, padding: '4px 8px', fontSize: 12 }}
                />
              </div>

              <div className="stack gap10" style={{ flex: 1, overflowY: 'auto' }}>
                {visibleChunks.length > 0 ? (
                  visibleChunks.map((ch) => (
                    <div key={ch.id} className="sub-panel">
                      <div className="between">
                        <span className="pill">{ch.originAnchor || `片段 #${ch.chunkIndex + 1}`}</span>
                        <span className="mono subtle">{ch.content.length} 字</span>
                      </div>
                      <div
                        style={{
                          fontSize: 12.8,
                          lineHeight: 1.72,
                          whiteSpace: 'pre-wrap',
                          color: 'var(--text)'
                        }}
                      >
                        {ch.content}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="notice">当前筛选条件下无匹配内容。</div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="m-foot" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="row wrap gap6">
            <button
              className="btn purple sm"
              disabled={!payload || extractingTpl}
              onClick={extractToTemplate}
            >
              <LayoutTemplate size={13} /> {extractingTpl ? '解析模板中…' : '提取为六要素模板'}
            </button>
            {docJob ? <CancelJobButton job={docJob} /> : <button
              className="btn sm"
              disabled={!payload || !!file?.projectReference || curatingDoc || noiseLocked}
              title={noiseLocked ? '已舍弃的文档需先恢复为关键文档，再进行提炼' : undefined}
              onClick={curateThisDoc}
            >
              <Sparkles size={13} /> {file?.projectReference ? '项目引用 · 不提炼' : noiseLocked ? '已舍弃 · 不可提炼' : curatingDoc ? '精炼中…' : '精炼为知识卡片'}
            </button>}
          </div>
          <div className="row gap8">
            <button className="btn" onClick={closeModal}>
              关闭
            </button>
            <button className="btn solid" disabled={!payload} onClick={askAboutThisDoc}>
              <Bot size={14} /> 针对本文档向 AI 提问
            </button>
          </div>
        </div>
      </div>
    </div>
    {mutator.confirmDocs && (
      <DocRoleConfirmModal
        docs={mutator.confirmDocs}
        onCancel={mutator.cancelConfirm}
        onConfirm={mutator.acceptConfirm}
      />
    )}
    </>
  )
}

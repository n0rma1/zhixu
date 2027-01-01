import React, { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  BookOpen,
  Bot,
  CalendarClock,
  ExternalLink,
  FileText,
  LayoutTemplate,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Sparkles
} from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { CatalogedFile, DocumentPreviewPayload, FileDocRole, Template } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'
import { useDocClassification } from '../stores/docClassification'
import { DocRoleConfirmModal, useDocRoleMutator } from './DocRoleActions'

const PLAN_EXTRACT_EXTS = /\.(xlsx|csv|md|markdown)$/i

type DocView = 'key' | 'demoted'

const categoryPillCls = (cat?: string) => {
  if (cat === '蓝图方案') return 'purple'
  if (cat === '需求规格' || cat === '详细设计') return 'blue'
  if (cat === '项目计划' || cat === '工作量评估') return 'amber'
  if (cat === '接口与数据' || cat === '测试与验收') return 'cyan'
  if (cat === '会议纪要') return 'green'
  return ''
}

const menuStyle: React.CSSProperties = {
  position: 'absolute',
  right: 0,
  top: 'calc(100% + 4px)',
  zIndex: 31,
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  minWidth: 136,
  padding: 4,
  background: 'var(--surface-solid)',
  border: '1px solid var(--border-strong)',
  borderRadius: 8,
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.18)'
}

export const KeyDocsPanel: React.FC<{ projectId?: string; title?: string }> = ({
  projectId,
  title
}) => {
  const { sources, providers, setModal, setFocusDoc, setDrawerMode, toggleDrawer, invoke, toast } =
    useAppStore()
  const openDocClassification = useDocClassification((s) => s.open)
  const [view, setView] = useState<DocView>('key')
  const [docs, setDocs] = useState<CatalogedFile[]>([])
  const [demoted, setDemoted] = useState<CatalogedFile[]>([])
  const [loading, setLoading] = useState(true)
  const [includeReference, setIncludeReference] = useState(false)
  const [catFilter, setCatFilter] = useState('全部')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [rowMenuId, setRowMenuId] = useState<string | null>(null)
  const [extractingId, setExtractingId] = useState<string | null>(null)

  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    Promise.all([
      invoke<CatalogedFile[]>(IPC_CHANNELS.SOURCE_LIST_KEY_DOCS, {
        projectId: projectId || undefined,
        includeReference
      }),
      invoke<CatalogedFile[]>(IPC_CHANNELS.SOURCE_LIST_DEMOTED_DOCS, {
        projectId: projectId || undefined
      })
    ]).then(([keyList, demotedList]) => {
      if (cancelled) return
      setDocs(keyList || [])
      setDemoted(demotedList || [])
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [projectId, includeReference, sources, refresh, invoke])

  // Manual corrections refresh global sources via bootstrap(); this re-run picks up
  // the new key / demoted split without a manual reload.
  const mutator = useDocRoleMutator()

  const activeList = view === 'key' ? docs : demoted

  const switchView = (next: DocView) => {
    setView(next)
    setCatFilter('全部')
    setSelectedIds(new Set())
    setRowMenuId(null)
  }

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const d of activeList) {
      const cat = d.docCategory || '核心文档'
      counts.set(cat, (counts.get(cat) || 0) + 1)
    }
    return [
      ['全部', activeList.length] as const,
      ...Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
    ]
  }, [activeList])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return activeList.filter((d) => {
      if (catFilter !== '全部' && (d.docCategory || '核心文档') !== catFilter) return false
      if (q && !(d.relPath + (d.docCategory || '') + d.docReason).toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [activeList, catFilter, search])

  const selectedDocs = activeList.filter((d) => selectedIds.has(d.id))

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const askAboutDoc = (doc: CatalogedFile) => {
    const fileName = doc.relPath.split('/').pop() || doc.relPath
    setFocusDoc({
      rawFileId: doc.id,
      title: fileName,
      category: doc.docCategory || '关键文档'
    })
    setDrawerMode('qa')
    toggleDrawer(true)
    toast(`已聚焦关键文档《${fileName}》，现在可以直接针对本文档全文提问`)
  }

  const extractAsTemplate = async (doc: CatalogedFile) => {
    setExtractingId(doc.id)
    const preview = await invoke<DocumentPreviewPayload>(IPC_CHANNELS.SOURCE_GET_FILE_CONTENT, {
      rawFileId: doc.id
    })
    if (!preview) {
      setExtractingId(null)
      return
    }
    const fileName = doc.relPath.split('/').pop() || doc.relPath
    const draft = await invoke<Partial<Template>>(IPC_CHANNELS.TEMPLATE_PARSE_SAMPLE, {
      filePath: doc.absPath,
      fileName,
      rawText: preview.fullText.slice(0, 14000),
      parseMode: 'induce',
      bindMaster: true
    })
    setExtractingId(null)
    if (draft) {
      setModal({ type: 'tplEditor', initialDraft: draft })
      toast(`已从《${fileName}》解析六要素模板草稿，可微调后保存复用`)
    }
  }

  const openOriginalFile = async (absPath: string) => {
    await invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: absPath })
  }

  const hasDefaultProvider = providers.some((p) => p.isDefault)
  const reclassifyDisabled = loading || docs.length === 0 || !hasDefaultProvider

  return (
    <div className="card">
      <div className="card-head wrap">
        <div className="row wrap gap8">
          <BookOpen size={16} style={{ color: 'var(--brand-text)' }} />
          <h3>
            {title || '已定位关键项目文档'}（{activeList.length} 份）
          </h3>
          <span className="subtle">
            {view === 'key'
              ? '自动识别蓝图、需求规格、详细设计、计划与纪要，支持人工纠偏（设为非关键 / 舍弃）后不被自动分级覆盖'
              : '人工降级与舍弃的文档在此找回，可一键恢复为关键文档并保持锁定'}
          </span>
        </div>
        <div className="row wrap gap8">
          {view === 'key' && (
            <label className="row gap4 subtle" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                style={{ width: 14, height: 14 }}
                checked={includeReference}
                onChange={(e) => setIncludeReference(e.target.checked)}
              />
              含辅助参考
            </label>
          )}
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={view === 'key' ? '搜索蓝图、设计文档名…' : '搜索已降级或舍弃的文档…'}
            style={{ width: 190, padding: '4px 8px', fontSize: 12 }}
          />
          {view === 'key' && (
            <button
              className="btn soft xs"
              disabled={reclassifyDisabled}
              title={
                !hasDefaultProvider
                  ? '需要先在「模型与设置」中配置并启用默认模型提供方'
                  : '调用模型重新归类当前列表文档（含辅助参考时覆盖更多文档），手动改过的分类不会被覆盖'
              }
              onClick={() => openDocClassification(docs)}
            >
              <Sparkles size={12} /> AI 重新分类
            </button>
          )}
          <button className="btn ghost xs" onClick={() => setRefresh((n) => n + 1)} title="刷新关键文档列表">
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      <div className="row wrap gap6" style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)' }}>
        <button
          type="button"
          className={`rtag ${view === 'key' ? 'active' : ''}`}
          onClick={() => switchView('key')}
        >
          关键文档 ({docs.length})
        </button>
        <button
          type="button"
          className={`rtag ${view === 'demoted' ? 'active' : ''}`}
          onClick={() => switchView('demoted')}
        >
          已降级与舍弃 ({demoted.length})
        </button>
      </div>

      {categories.length > 1 && (
        <div
          className="row wrap gap6"
          style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)' }}
        >
          {categories.map(([cat, cnt]) => (
            <button
              key={cat}
              type="button"
              className={`rtag ${catFilter === cat ? 'active' : ''}`}
              onClick={() => setCatFilter(cat)}
            >
              {cat} ({cnt})
            </button>
          ))}
        </div>
      )}

      {selectedIds.size > 0 && (
        <div
          className="row wrap gap8"
          style={{ padding: '8px 16px', borderBottom: '1px solid var(--border)', background: 'var(--brand-soft)' }}
        >
          <span className="subtle">已选 <strong>{selectedIds.size}</strong> 份文档</span>
          {view === 'key' ? (
            <>
              <button className="btn soft sm" disabled={mutator.busy}
                onClick={() => mutator.mutate(selectedDocs, 'reference')}>
                <FileText size={12} /> 设为非关键
              </button>
              <button className="btn amber sm" disabled={mutator.busy}
                onClick={() => mutator.mutate(selectedDocs, 'noise')}>
                <Archive size={12} /> 舍弃
              </button>
            </>
          ) : (
            <button className="btn solid sm" disabled={mutator.busy}
              onClick={() => mutator.mutate(selectedDocs, 'key')}>
              <RotateCcw size={12} /> 恢复为关键文档
            </button>
          )}
          <button className="btn ghost xs" onClick={() => setSelectedIds(new Set())}>清空勾选</button>
        </div>
      )}

      <div style={{ maxHeight: 380, overflowY: 'auto' }}>
        {loading ? (
          <div className="card-pad subtle">正在加载已定位的关键文档…</div>
        ) : filtered.length === 0 ? (
          <div className="card-pad subtle">
            {activeList.length
              ? '没有符合当前筛选条件的文档，请调整分类或搜索词。'
              : view === 'key'
                ? '当前暂无定位到的关键文档。挂载本地目录并完成编目后，蓝图、需求、详细设计、计划等核心文档会自动归类呈现在此。'
                : '暂无人工降级或舍弃的文档。在关键文档列表中对单份或多份文档执行「设为非关键 / 舍弃」后，可在此找回并恢复。'}
          </div>
        ) : (
          filtered.map((doc) => {
            const fileName = doc.relPath.split('/').pop() || doc.relPath
            const demotedStatus = doc.docRole === 'noise' ? '已舍弃' : '非关键'
            return (
              <div key={doc.id} className="lrow" style={{ alignItems: 'center' }}>
                <input
                  type="checkbox"
                  style={{ width: 14, height: 14, flexShrink: 0 }}
                  checked={selectedIds.has(doc.id)}
                  onChange={() => toggleSelect(doc.id)}
                  onClick={(e) => e.stopPropagation()}
                />
                <FileText
                  size={16}
                  style={{ color: view === 'key' ? 'var(--brand-text)' : 'var(--text-3)', flexShrink: 0 }}
                />
                <div
                  className="col flex1 gap4"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setModal({ type: 'docViewer', rawFileId: doc.id })}
                >
                  <div className="row wrap gap6">
                    {view === 'demoted' && (
                      <span className={`pill ${doc.docRole === 'noise' ? 'amber' : ''}`}>{demotedStatus}</span>
                    )}
                    <span className={`pill ${categoryPillCls(doc.docCategory)}`}>
                      {doc.docCategory || '核心文档'}
                    </span>
                    {view === 'key' && doc.referenced && <span className="pill cyan">仅引用 · 产品原件</span>}
                    <strong className="ellipsis" style={{ maxWidth: 420 }}>
                      {fileName}
                    </strong>
                    {view === 'key' && <span className="subtle">价值分 {doc.importanceScore}</span>}
                    {doc.docRoleLocked && <span className="pill cyan">人工锁定</span>}
                    {doc.cardCount > 0 && (
                      <span className="pill green">
                        {view === 'key' ? `已提炼 ${doc.cardCount} 卡` : `关联 ${doc.cardCount} 卡`}
                      </span>
                    )}
                  </div>
                  <div className="row wrap gap8 subtle">
                    <span className="mono ellipsis" style={{ maxWidth: 460 }}>
                      {doc.relPath}
                    </span>
                    {projectId && !doc.projectId && view === 'key' && <span className="pill cyan">产品标准层</span>}
                    {doc.sourceName && <span>· 目录：{doc.sourceName}</span>}
                  </div>
                </div>
                <div className="row wrap gap6" style={{ flexShrink: 0 }}>
                  {view === 'key' ? (
                    <>
                      <button
                        className="btn sm"
                        onClick={() => setModal({ type: 'docViewer', rawFileId: doc.id })}
                      >
                        <BookOpen size={12} /> 查看
                      </button>
                      <button className="btn soft sm" onClick={() => askAboutDoc(doc)}>
                        <Bot size={12} /> AI 提问
                      </button>
                      <button
                        className="btn purple sm"
                        disabled={extractingId === doc.id}
                        onClick={() => extractAsTemplate(doc)}
                      >
                        <LayoutTemplate size={12} />{' '}
                        {extractingId === doc.id ? '解析中…' : '提取为模板'}
                      </button>
                      {doc.docCategory === '项目计划' && PLAN_EXTRACT_EXTS.test(doc.ext) && (
                        <button
                          className="btn amber sm"
                          disabled={!hasDefaultProvider}
                          title={
                            !hasDefaultProvider
                              ? '需要先配置并启用默认模型提供方'
                              : '调用模型解析表中的任务与排期，快速导入项目计划（甘特图）'
                          }
                          onClick={() => setModal({ type: 'planExtract', rawFileId: doc.id })}
                        >
                          <CalendarClock size={12} /> 提取计划
                        </button>
                      )}
                      <div style={{ position: 'relative' }}>
                        <button
                          className="btn ghost xs"
                          onClick={(e) => {
                            e.stopPropagation()
                            setRowMenuId(rowMenuId === doc.id ? null : doc.id)
                          }}
                          title="人工纠偏：设为非关键 / 舍弃"
                        >
                          <MoreHorizontal size={14} />
                        </button>
                        {rowMenuId === doc.id && (
                          <>
                            <div
                              style={{ position: 'fixed', inset: 0, zIndex: 30 }}
                              onClick={() => setRowMenuId(null)}
                            />
                            <div style={menuStyle} className="card">
                              <button
                                className="btn ghost sm"
                                disabled={mutator.busy}
                                style={{ justifyContent: 'flex-start' }}
                                onClick={() => {
                                  setRowMenuId(null)
                                  mutator.mutate([doc], 'reference')
                                }}
                              >
                                <FileText size={12} /> 设为非关键
                              </button>
                              <button
                                className="btn ghost sm"
                                disabled={mutator.busy}
                                style={{ justifyContent: 'flex-start', color: 'var(--amber-text)' }}
                                onClick={() => {
                                  setRowMenuId(null)
                                  mutator.mutate([doc], 'noise')
                                }}
                              >
                                <Archive size={12} /> 舍弃
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        className="btn solid sm"
                        disabled={mutator.busy}
                        onClick={() => mutator.mutate([doc], 'key')}
                        title="恢复后回到关键文档列表，并保持人工锁定不被自动分级覆盖"
                      >
                        <RotateCcw size={12} /> 恢复为关键文档
                      </button>
                      <button
                        className="btn sm"
                        onClick={() => setModal({ type: 'docViewer', rawFileId: doc.id })}
                      >
                        <BookOpen size={12} /> 查看
                      </button>
                      <button
                        className="btn ghost xs"
                        onClick={() => openOriginalFile(doc.absPath)}
                        title="在本地访达中定位原文件"
                      >
                        <ExternalLink size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>

      {mutator.confirmDocs && (
        <DocRoleConfirmModal
          docs={mutator.confirmDocs}
          onCancel={mutator.cancelConfirm}
          onConfirm={mutator.acceptConfirm}
        />
      )}
    </div>
  )
}

import React, { useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Bot,
  CalendarClock,
  ExternalLink,
  FileText,
  LayoutTemplate,
  RefreshCw,
  Sparkles
} from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { CatalogedFile, DocumentPreviewPayload, Template } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'
import { useDocClassification } from '../stores/docClassification'

const PLAN_EXTRACT_EXTS = /\.(xlsx|csv|md|markdown)$/i

const categoryPillCls = (cat?: string) => {
  if (cat === '蓝图方案') return 'purple'
  if (cat === '需求规格' || cat === '详细设计') return 'blue'
  if (cat === '项目计划' || cat === '工作量评估') return 'amber'
  if (cat === '接口与数据' || cat === '测试与验收') return 'cyan'
  if (cat === '会议纪要') return 'green'
  return ''
}

export const KeyDocsPanel: React.FC<{ projectId?: string; title?: string }> = ({
  projectId,
  title
}) => {
  const { sources, providers, setModal, setFocusDoc, setDrawerMode, toggleDrawer, invoke, toast } =
    useAppStore()
  const openDocClassification = useDocClassification((s) => s.open)
  const [docs, setDocs] = useState<CatalogedFile[]>([])
  const [loading, setLoading] = useState(true)
  const [includeReference, setIncludeReference] = useState(false)
  const [catFilter, setCatFilter] = useState('全部')
  const [search, setSearch] = useState('')
  const [extractingId, setExtractingId] = useState<string | null>(null)

  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    invoke<CatalogedFile[]>(IPC_CHANNELS.SOURCE_LIST_KEY_DOCS, {
      projectId: projectId || undefined,
      includeReference
    }).then((list) => {
      if (cancelled) return
      setDocs(list || [])
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [projectId, includeReference, sources, refresh, invoke])

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const d of docs) {
      const cat = d.docCategory || '核心文档'
      counts.set(cat, (counts.get(cat) || 0) + 1)
    }
    return [
      ['全部', docs.length] as const,
      ...Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
    ]
  }, [docs])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return docs.filter((d) => {
      if (catFilter !== '全部' && (d.docCategory || '核心文档') !== catFilter) return false
      if (q && !(d.relPath + (d.docCategory || '') + d.docReason).toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [docs, catFilter, search])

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
            {title || '已定位关键项目文档'}（{docs.length} 份）
          </h3>
          <span className="subtle">自动识别蓝图、需求规格、详细设计、计划与纪要，支持工具内查看、直接提问或提取为模板</span>
        </div>
        <div className="row wrap gap8">
          <label className="row gap4 subtle" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              style={{ width: 14, height: 14 }}
              checked={includeReference}
              onChange={(e) => setIncludeReference(e.target.checked)}
            />
            含辅助参考
          </label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索蓝图、设计文档名…"
            style={{ width: 190, padding: '4px 8px', fontSize: 12 }}
          />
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
          <button className="btn ghost xs" onClick={() => setRefresh((n) => n + 1)} title="刷新关键文档列表">
            <RefreshCw size={12} />
          </button>
        </div>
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

      <div style={{ maxHeight: 380, overflowY: 'auto' }}>
        {loading ? (
          <div className="card-pad subtle">正在加载已定位的关键文档…</div>
        ) : filtered.length === 0 ? (
          <div className="card-pad subtle">
            {docs.length ? '没有符合当前筛选条件的文档，请调整分类或搜索词。' :
              '当前暂无定位到的关键文档。挂载本地目录并完成编目后，蓝图、需求、详细设计、计划等核心文档会自动归类呈现在此。'}
          </div>
        ) : (
          filtered.map((doc) => {
            const fileName = doc.relPath.split('/').pop() || doc.relPath
            return (
              <div key={doc.id} className="lrow" style={{ alignItems: 'center' }}>
                <FileText size={16} style={{ color: 'var(--brand-text)', flexShrink: 0 }} />
                <div
                  className="col flex1 gap4"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setModal({ type: 'docViewer', rawFileId: doc.id })}
                >
                  <div className="row wrap gap6">
                    {doc.referenced && <span className="pill cyan">仅引用 · 产品原件</span>}
                    <span className={`pill ${categoryPillCls(doc.docCategory)}`}>
                      {doc.docCategory || '核心文档'}
                    </span>
                    <strong className="ellipsis" style={{ maxWidth: 420 }}>
                      {fileName}
                    </strong>
                    <span className="subtle">价值分 {doc.importanceScore}</span>
                    {doc.cardCount > 0 && <span className="pill green">已提炼 {doc.cardCount} 卡</span>}
                  </div>
                  <div className="row wrap gap8 subtle">
                    <span className="mono ellipsis" style={{ maxWidth: 460 }}>
                      {doc.relPath}
                    </span>
                    {projectId && !doc.projectId && <span className="pill cyan">产品标准层</span>}
                    {doc.sourceName && <span>· 目录：{doc.sourceName}</span>}
                  </div>
                </div>
                <div className="row wrap gap6" style={{ flexShrink: 0 }}>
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
                  <button
                    className="btn ghost xs"
                    onClick={() => openOriginalFile(doc.absPath)}
                    title="在本地访达中定位原文件"
                  >
                    <ExternalLink size={12} />
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

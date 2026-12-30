import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Download,
  Edit3,
  LayoutTemplate,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2
} from 'lucide-react'
import { PLAYBOOKS, STATUS_LABELS, TIER_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type {
  Deliverable,
  DeliverableVersion,
  EstimateRow,
  KnowledgeTier,
  PptSlide,
  PptThemeId,
  Template
} from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'
import { renderPptSlideSvg } from '../utils/pptSvg'

const tierColor = (t: KnowledgeTier) => (t === 'personal' ? 'purple' : t === 'product' ? 'cyan' : 'blue')

export const StudioPage: React.FC = () => {
  const {
    activeDelivId,
    deliverables,
    projects,
    templates,
    setPage,
    openStudio,
    setModal,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const d = deliverables.find((x) => x.id === activeDelivId) || deliverables[0]
  const [rightTab, setRightTab] = useState<'refs' | 'open' | 'qa' | 'diff'>('refs')
  const [protoDevice, setProtoDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [slideIdx, setSlideIdx] = useState(0)
  const [editingSecIdx, setEditingSecIdx] = useState<number | null>(null)
  const [editingSecText, setEditingSecText] = useState('')
  const [versions, setVersions] = useState<DeliverableVersion[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setSlideIdx(0)
    setEditingSecIdx(null)
  }, [d?.id])

  useEffect(() => {
    if (d && rightTab === 'diff') {
      invoke<DeliverableVersion[]>(IPC_CHANNELS.DELIVERABLE_GET_VERSIONS, { id: d.id }).then((v) => {
        if (v) setVersions(v)
      })
    }
  }, [d?.id, d?.currentVersionNum, rightTab])

  if (!d) {
    return <div className="card card-pad subtle">暂无交付物，请先新建。</div>
  }

  const p = projects.find((x) => x.id === d.projectId) || projects[0]
  const tpl = templates.find((t) => t.id === d.templateId)
  const pb = (p ? PLAYBOOKS[p.line] : PLAYBOOKS['交付实施']) || PLAYBOOKS['交付实施']
  const curIdx = pb.findIndex((x) => x.id === tpl?.code)
  const nextStep = curIdx >= 0 && curIdx < pb.length - 1 ? pb[curIdx + 1] : { id: 'test', name: '测试用例' }

  const saveContent = async (
    nextContent: Deliverable['content'],
    diffSummary?: string,
    bumpVersion = true
  ) => {
    await invoke(IPC_CHANNELS.DELIVERABLE_SAVE_CONTENT, {
      id: d.id,
      content: nextContent,
      diffSummary,
      bumpVersion
    })
    await bootstrap()
  }

  const toggleStatus = async () => {
    const next = d.status === 'confirmed' ? 'draft' : 'confirmed'
    await invoke(IPC_CHANNELS.DELIVERABLE_UPDATE_STATUS, { id: d.id, status: next })
    await bootstrap()
    toast(`状态已更新为「${STATUS_LABELS[next]}」`)
  }

  const aiModifySection = async (sectionIndex: number, action: 'rewrite' | 'expand') => {
    setBusy(true)
    const updated = await invoke<Deliverable>(IPC_CHANNELS.GENERATION_REWRITE_SECTION, {
      deliverableId: d.id,
      sectionIndex,
      action
    })
    setBusy(false)
    if (updated) {
      await bootstrap()
      toast(action === 'rewrite' ? 'AI 章节局部改写完成' : '已按三层知识补充引用依据')
    }
  }

  const runQa = async () => {
    await invoke(IPC_CHANNELS.GENERATION_RUN_QA, { id: d.id })
    await bootstrap()
    setRightTab('qa')
    toast('自动质检已重新运行')
  }

  const convertOpenItem = async (openItemId: string) => {
    await invoke(IPC_CHANNELS.TODO_CONVERT_FROM_OPEN_ITEM, { deliverableId: d.id, openItemId })
    await bootstrap()
    toast('已转为项目待办并建立双向追溯关联')
  }

  const writeBackKb = async () => {
    await invoke(IPC_CHANNELS.DELIVERABLE_WRITE_BACK_KB, { id: d.id })
    await bootstrap()
    toast('已提炼核心结论送入「三层知识库 → AI 提炼队列」')
  }

  const convertToPpt = async () => {
    const created = await invoke<Deliverable>(IPC_CHANNELS.PPT_CONVERT_FROM_DELIVERABLE, {
      deliverableId: d.id
    })
    if (created) {
      await bootstrap()
      openStudio(created.id)
      toast(`已由 ppt-master 转换为 ${created.content.slides?.length || 0} 页 16:9 演示稿`)
    }
  }

  const extractTemplate = async () => {
    const draft = await invoke<Partial<Template>>(IPC_CHANNELS.TEMPLATE_EXTRACT_FROM_DELIVERABLE, {
      deliverableId: d.id
    })
    if (draft) {
      setModal({ type: 'tplEditor', initialDraft: draft })
    }
  }

  const rollbackVersion = async (versionNum: number) => {
    await invoke(IPC_CHANNELS.DELIVERABLE_ROLLBACK_VERSION, { id: d.id, versionNum })
    await bootstrap()
    toast(`已回滚恢复至 V${versionNum} 快照`)
  }

  // ==================== Mode-specific Editor Rendering ====================
  const renderEditor = () => {
    // 1. Workload Estimate Live-Calc Table
    if (d.mode === 'table' && d.content.tableMeta?.type === 'estimate') {
      const rows = (d.content.rows || []) as EstimateRow[]
      const riskPct = Number(d.content.tableMeta.riskPct ?? 15)
      let sumPm = 0,
        sumDev = 0,
        sumQa = 0,
        sumDays = 0,
        sumCost = 0
      rows.forEach((r) => {
        const days = Number(r.pm || 0) + Number(r.dev || 0) + Number(r.qa || 0)
        sumPm += Number(r.pm || 0)
        sumDev += Number(r.dev || 0)
        sumQa += Number(r.qa || 0)
        sumDays += days
        sumCost += days * Number(r.price || 0)
      })
      const riskDays = Number(((sumDays * riskPct) / 100).toFixed(1))
      const totalDays = Number((sumDays + riskDays).toFixed(1))
      const totalCost = Math.round(sumCost * (1 + riskPct / 100))

      const updateRow = (idx: number, field: keyof EstimateRow, value: string | number) => {
        const nextRows = rows.map((r, i) => (i === idx ? { ...r, [field]: value } : r))
        saveContent({ ...d.content, rows: nextRows }, '更新工作量评估项', false)
      }

      const addRow = () => {
        const nextRows: EstimateRow[] = [
          ...rows,
          { name: '新增定制模块', kind: '二次开发', pm: 1, dev: 4, qa: 1.5, price: 2200, note: '待补充前提假设' }
        ]
        saveContent({ ...d.content, rows: nextRows }, '新增工作量评估项', true)
      }

      return (
        <div className="card card-pad stack">
          <div className="between wrap">
            <div>
              <h2 style={{ fontSize: 16 }}>可计算工作量评估表</h2>
              <span className="subtle">实时重算人日与报价，导出 .xlsx 自动写入真实 Excel 公式</span>
            </div>
            <div className="row gap8">
              <label className="row gap6" style={{ fontSize: 12.5 }}>
                风险系数(%)
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={riskPct}
                  style={{ width: 66 }}
                  onChange={(e) =>
                    saveContent(
                      { ...d.content, tableMeta: { ...d.content.tableMeta!, riskPct: Number(e.target.value) } },
                      '调整风险系数',
                      false
                    )
                  }
                />
              </label>
              <button className="btn soft sm" onClick={addRow}>
                <Plus size={13} /> 新增工作项
              </button>
            </div>
          </div>

          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>工作项/模块</th>
                  <th>类型</th>
                  <th>顾问/产品</th>
                  <th>研发</th>
                  <th>测试</th>
                  <th>小计人日</th>
                  <th>单价(元)</th>
                  <th>估算费用</th>
                  <th>估算假设与风险</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const days = Number(r.pm || 0) + Number(r.dev || 0) + Number(r.qa || 0)
                  const cost = days * Number(r.price || 0)
                  return (
                    <tr key={idx}>
                      <td>
                        <input
                          type="text"
                          defaultValue={r.name}
                          onBlur={(e) => updateRow(idx, 'name', e.target.value)}
                        />
                      </td>
                      <td>
                        <select value={r.kind} onChange={(e) => updateRow(idx, 'kind', e.target.value)}>
                          {['参数配置', '二次开发', '集成开发', '交付实施'].map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                      </td>
                      <td style={{ width: 68 }}>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          defaultValue={r.pm}
                          onBlur={(e) => updateRow(idx, 'pm', Number(e.target.value))}
                        />
                      </td>
                      <td style={{ width: 68 }}>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          defaultValue={r.dev}
                          onBlur={(e) => updateRow(idx, 'dev', Number(e.target.value))}
                        />
                      </td>
                      <td style={{ width: 68 }}>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          defaultValue={r.qa}
                          onBlur={(e) => updateRow(idx, 'qa', Number(e.target.value))}
                        />
                      </td>
                      <td>
                        <strong>{days}</strong>
                      </td>
                      <td style={{ width: 84 }}>
                        <input
                          type="number"
                          step="100"
                          min={0}
                          defaultValue={r.price}
                          onBlur={(e) => updateRow(idx, 'price', Number(e.target.value))}
                        />
                      </td>
                      <td className="mono">¥{cost.toLocaleString()}</td>
                      <td>
                        <input
                          type="text"
                          defaultValue={r.note}
                          onBlur={(e) => updateRow(idx, 'note', e.target.value)}
                        />
                      </td>
                    </tr>
                  )
                })}
                <tr className="sum-row">
                  <td colSpan={2}>基础人日合计</td>
                  <td>{sumPm}</td>
                  <td>{sumDev}</td>
                  <td>{sumQa}</td>
                  <td>{sumDays} 人日</td>
                  <td>—</td>
                  <td className="mono">¥{sumCost.toLocaleString()}</td>
                  <td>不含风险预留</td>
                </tr>
                <tr className="sum-row">
                  <td colSpan={5}>
                    含 {riskPct}% 风险预留总计（+{riskDays} 人日）
                  </td>
                  <td style={{ color: 'var(--brand)' }}>{totalDays} 人日</td>
                  <td>—</td>
                  <td className="mono" style={{ color: 'var(--brand)' }}>
                    ¥{totalCost.toLocaleString()}
                  </td>
                  <td>对外报价须人工最终核定</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )
    }

    // 2. Generic Editable Table
    if (d.mode === 'table') {
      const cols = d.content.tableMeta?.cols || ['列1', '列2', '列3']
      const rows = (d.content.rows || []) as string[][]
      const updateCell = (ri: number, ci: number, val: string) => {
        const nextRows = rows.map((r, i) => (i === ri ? r.map((c, j) => (j === ci ? val : c)) : r))
        saveContent({ ...d.content, rows: nextRows }, '编辑表格单元格', false)
      }
      const addRow = () => {
        const nextRows = [...rows, cols.map((_, i) => (i === 0 ? `ROW-0${rows.length + 1}` : '待补充'))]
        saveContent({ ...d.content, rows: nextRows }, '添加表格行', true)
      }

      return (
        <div className="card card-pad stack">
          <div className="between">
            <div>
              <h2 style={{ fontSize: 16 }}>{tpl?.name || '表格交付物'} · 表格编辑器</h2>
              <span className="subtle">直接编辑单元格，支持导出 .xlsx / .pdf / .docx / .md / .txt</span>
            </div>
            <button className="btn soft sm" onClick={addRow}>
              <Plus size={13} /> 添加一行
            </button>
          </div>
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  {cols.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((cell, ci) => (
                      <td key={ci}>
                        <input
                          type="text"
                          defaultValue={cell}
                          onBlur={(e) => updateCell(ri, ci, e.target.value)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )
    }

    // 3. Embedded ppt-master 16:9 Vector Slide Studio
    if (d.mode === 'ppt') {
      const slides = d.content.slides || []
      const curIdxSafe = Math.max(0, Math.min(slideIdx, Math.max(0, slides.length - 1)))
      const curSlide = slides[curIdxSafe]
      const theme: PptThemeId = d.content.pptTheme || 'navy'

      const updateSlide = (patch: Partial<PptSlide>) => {
        const nextSlides = slides.map((s, i) => (i === curIdxSafe ? { ...s, ...patch } : s))
        saveContent({ ...d.content, slides: nextSlides }, `编辑 P${curIdxSafe + 1}`, false)
      }

      const addSlide = () => {
        const nextSlides: PptSlide[] = [
          ...slides,
          {
            title: `新增幻灯片 P${slides.length + 1}`,
            layout: 'cards',
            sub: '补充本页核心业务结论',
            bullets: ['要点一：补充关键业务策略', '要点二：引用三层知识依据 [1]'],
            note: '待补充演讲者备注'
          }
        ]
        saveContent({ ...d.content, slides: nextSlides }, '新增幻灯片', true)
        setSlideIdx(nextSlides.length - 1)
      }

      const delSlide = (idx: number) => {
        if (slides.length <= 1) return
        const nextSlides = slides.filter((_, i) => i !== idx)
        saveContent({ ...d.content, slides: nextSlides }, `删除 P${idx + 1}`, true)
        setSlideIdx(Math.max(0, idx - 1))
      }

      const redrawSlide = async () => {
        await invoke(IPC_CHANNELS.PPT_REDRAW_SLIDE, { deliverableId: d.id, slideIndex: curIdxSafe })
        await bootstrap()
        toast('ppt-master 已切换本页矢量版式并重绘 SVG')
      }

      return (
        <div className="card card-pad stack">
          <div className="ppt-pipe between">
            <div className="row wrap gap6">
              <span className="pill purple">
                <Presentation size={12} /> 内嵌 ppt-master Skill
              </span>
              <span>Design Spec → 16:9 矢量 SVG → 原生 DrawingML 可编辑 .pptx</span>
            </div>
            <div className="row gap6">
              <select
                value={theme}
                style={{ width: 'auto', padding: '3px 8px', fontSize: 12 }}
                onChange={(e) =>
                  saveContent({ ...d.content, pptTheme: e.target.value as PptThemeId }, '切换PPT主题', false)
                }
              >
                <option value="navy">商务深蓝 (Navy)</option>
                <option value="indigo">科技靛蓝 (Indigo)</option>
                <option value="minimal">极简咨询白 (Minimal)</option>
              </select>
              <button className="btn purple sm" onClick={redrawSlide}>
                <Sparkles size={12} /> AI 重绘本页版式
              </button>
              <button className="btn soft sm" onClick={addSlide}>
                <Plus size={12} /> 加一页
              </button>
            </div>
          </div>

          <div className="ppt-grid">
            <div className="ppt-thumbs">
              {slides.map((s, i) => (
                <div
                  key={i}
                  className={`ppt-thumb ${i === curIdxSafe ? 'on' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setSlideIdx(i)}
                >
                  <div className="between">
                    <span className="pill purple" style={{ fontSize: 10 }}>
                      P{i + 1} · {s.layout}
                    </span>
                    {slides.length > 1 && (
                      <button
                        className="btn ghost xs"
                        onClick={(e) => {
                          e.stopPropagation()
                          delSlide(i)
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                  <strong className="ellipsis" style={{ fontSize: 12 }}>
                    {s.title}
                  </strong>
                </div>
              ))}
            </div>

            {curSlide && (
              <div className="stack gap10">
                <div
                  className="ppt-canvas-box"
                  dangerouslySetInnerHTML={{
                    __html: renderPptSlideSvg(curSlide, curIdxSafe, slides.length, theme)
                  }}
                />
                <div className="grid2">
                  <label className="field">
                    <span>当前页标题</span>
                    <input
                      key={`t_${d.id}_${curIdxSafe}`}
                      type="text"
                      defaultValue={curSlide.title}
                      onBlur={(e) => updateSlide({ title: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>副标题 / 结论摘要</span>
                    <input
                      key={`sub_${d.id}_${curIdxSafe}`}
                      type="text"
                      defaultValue={curSlide.sub}
                      onBlur={(e) => updateSlide({ sub: e.target.value })}
                    />
                  </label>
                </div>
                <label className="field">
                  <span>核心要点（每行 1 条，冒号前将渲染为卡片标题）</span>
                  <textarea
                    key={`b_${d.id}_${curIdxSafe}`}
                    rows={3}
                    defaultValue={(curSlide.bullets || []).join('\n')}
                    onBlur={(e) =>
                      updateSlide({
                        bullets: e.target.value
                          .split('\n')
                          .map((x) => x.trim())
                          .filter(Boolean)
                      })
                    }
                  />
                </label>
                <label className="field">
                  <span>演讲者备注（Speaker Notes · 导出 .pptx 自动写入备注栏）</span>
                  <textarea
                    key={`n_${d.id}_${curIdxSafe}`}
                    rows={2}
                    defaultValue={curSlide.note}
                    onBlur={(e) => updateSlide({ note: e.target.value })}
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      )
    }

    // 4. Prototype (Sandboxed Iframe Preview + Spec Sections) & Document Editor
    const sections = d.content.sections || []
    return (
      <div className="stack">
        {d.mode === 'proto' && (
          <div className="card card-pad stack">
            <div className="between wrap">
              <div>
                <h2 style={{ fontSize: 15.5 }}>实时 HTML 可交互线框预览（隔离沙箱）</h2>
                <span className="subtle">
                  使用 iframe sandbox=&quot;allow-scripts&quot; 隔离渲染，支持切换桌面/移动视口并导出独立 HTML
                </span>
              </div>
              <div className="tabs">
                <button
                  className={protoDevice === 'desktop' ? 'on' : ''}
                  onClick={() => setProtoDevice('desktop')}
                >
                  桌面端
                </button>
                <button
                  className={protoDevice === 'mobile' ? 'on' : ''}
                  onClick={() => setProtoDevice('mobile')}
                >
                  移动端
                </button>
              </div>
            </div>
            <div className={`wf-frame ${protoDevice === 'mobile' ? 'mobile' : ''}`}>
              <iframe
                title="原型隔离预览"
                sandbox="allow-scripts"
                srcDoc={d.content.protoHtml || '<body><p>暂无原型代码</p></body>'}
              />
            </div>
          </div>
        )}

        {sections.map((sec, idx) => (
          <div key={idx} className="sec-block stack gap8">
            <div className="between wrap">
              <strong style={{ fontSize: 14.5 }}>
                {idx + 1}. {sec.title}
              </strong>
              <div className="row gap6">
                {editingSecIdx === idx ? (
                  <>
                    <button
                      className="btn solid xs"
                      onClick={async () => {
                        const nextSecs = sections.map((s, i) =>
                          i === idx ? { ...s, body: editingSecText } : s
                        )
                        await saveContent({ ...d.content, sections: nextSecs }, `手工编辑章节《${sec.title}》`, true)
                        setEditingSecIdx(null)
                        toast(`章节已保存并升级至 V${d.currentVersionNum + 1}`)
                      }}
                    >
                      保存 (V+1)
                    </button>
                    <button className="btn ghost xs" onClick={() => setEditingSecIdx(null)}>
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn ghost xs"
                      onClick={() => {
                        setEditingSecIdx(idx)
                        setEditingSecText(sec.body)
                      }}
                    >
                      <Edit3 size={12} /> 编辑
                    </button>
                    <button
                      className="btn purple xs"
                      disabled={busy}
                      onClick={() => aiModifySection(idx, 'rewrite')}
                    >
                      <Sparkles size={12} /> AI 改写
                    </button>
                    <button
                      className="btn soft xs"
                      disabled={busy}
                      onClick={() => aiModifySection(idx, 'expand')}
                    >
                      补充引用依据
                    </button>
                  </>
                )}
              </div>
            </div>
            {editingSecIdx === idx ? (
              <textarea
                rows={6}
                value={editingSecText}
                onChange={(e) => setEditingSecText(e.target.value)}
              />
            ) : (
              <div style={{ lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>{sec.body}</div>
            )}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div>
      <div className="page-head">
        <div className="col gap4">
          <div className="row wrap gap6">
            <button className="btn ghost sm" onClick={() => setPage('deliverables')}>
              ← 交付物
            </button>
            {p && <span className="pill blue">{p.name}</span>}
            <span className={`pill ${d.status === 'confirmed' ? 'green' : 'amber'}`}>
              {STATUS_LABELS[d.status]} · V{d.currentVersionNum}
            </span>
            <span className="pill">{d.modelUsed}</span>
          </div>
          <h1>{d.title}</h1>
        </div>
        <div className="row wrap gap6">
          <button className="btn sm" onClick={toggleStatus}>
            {d.status === 'confirmed' ? '退回草稿' : '标记已确认'}
          </button>
          <button className="btn soft sm" onClick={() => setModal({ type: 'export', deliverableId: d.id })}>
            <Download size={13} /> 导出
          </button>
          <button
            className="btn solid sm"
            onClick={() =>
              setModal({
                type: 'wizard',
                projectId: d.projectId,
                templateId: nextStep.id,
                upstreamIds: [d.id],
                req: `承接上游《${d.title}》(V${d.currentVersionNum})，自动继承已确认规则与三层引用编写下游交付物。`
              })
            }
          >
            <ArrowRight size={13} /> 生成{nextStep.name}
          </button>
        </div>
      </div>

      <div className="studio-grid">
        <div className="stack">
          {renderEditor()}

          <div className="card card-pad between wrap">
            <div className="row wrap gap8">
              <span className="subtle">闭环沉淀：</span>
              {d.mode !== 'ppt' && (
                <button className="btn purple sm" onClick={convertToPpt}>
                  <Presentation size={13} /> 生成 PPT
                </button>
              )}
              <button className="btn sm" onClick={writeBackKb}>
                <BookOpen size={13} /> 回写知识库
              </button>
              <button className="btn sm" onClick={extractTemplate}>
                <LayoutTemplate size={13} /> 提取模板
              </button>
            </div>
            <span className="subtle">所有修改与引用快照持久化保存在本机 SQLite</span>
          </div>
        </div>

        {/* Right 4-Tab Inspector */}
        <div className="card">
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
            <div className="tabs" style={{ width: '100%', justifyContent: 'space-between' }}>
              <button className={rightTab === 'refs' ? 'on' : ''} onClick={() => setRightTab('refs')}>
                依据({d.citations.length})
              </button>
              <button className={rightTab === 'open' ? 'on' : ''} onClick={() => setRightTab('open')}>
                待确认({d.openItems.length})
              </button>
              <button className={rightTab === 'qa' ? 'on' : ''} onClick={() => setRightTab('qa')}>
                质检
              </button>
              <button className={rightTab === 'diff' ? 'on' : ''} onClick={() => setRightTab('diff')}>
                版本
              </button>
            </div>
          </div>

          <div className="card-pad">
            {rightTab === 'refs' && (
              <div className="stack gap10">
                <div className="subtle">
                  生成时已锁定不可变引用快照（共 {d.citations.length} 张三层知识卡片，原文件移除不影响追溯）：
                </div>
                {d.citations.map((c) => (
                  <div key={`${c.cardId}_${c.index}`} className="notice stack gap4">
                    <div className="between">
                      <strong style={{ color: 'var(--brand)' }}>
                        [{c.index}] {c.title}
                      </strong>
                      <span className={`pill ${tierColor(c.tier)}`}>{TIER_LABELS[c.tier]}</span>
                    </div>
                    <div>{c.content}</div>
                    <div className="subtle mono">
                      {c.origin} · {c.version}
                    </div>
                  </div>
                ))}
                {d.citations.length === 0 && <div className="subtle">未挂载知识卡片。</div>}
              </div>
            )}

            {rightTab === 'open' && (
              <div className="stack gap10">
                <div className="subtle">自动提取正文【待确认】事项，可一键转为项目待办并双向追溯：</div>
                {d.openItems.length > 0 ? (
                  d.openItems.map((o) => (
                    <div key={o.id} className="notice amber stack gap6">
                      <div>{o.text}</div>
                      <div className="between">
                        {o.converted ? (
                          <span className="pill green">已转入待办</span>
                        ) : (
                          <button className="btn solid xs" onClick={() => convertOpenItem(o.id)}>
                            转为项目待办
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="notice green">当前交付物无未决待确认项。</div>
                )}
              </div>
            )}

            {rightTab === 'qa' && (
              <div className="stack gap10">
                <div className="between card card-pad" style={{ padding: 12 }}>
                  <div>
                    <div className="subtle">模板自动质检评分</div>
                    <strong
                      style={{
                        fontSize: 22,
                        color: d.qaResult.score >= 90 ? 'var(--green)' : 'var(--amber)'
                      }}
                    >
                      {d.qaResult.score} 分
                    </strong>
                  </div>
                  <button className="btn soft sm" onClick={runQa}>
                    <RefreshCw size={13} /> 重新质检
                  </button>
                </div>
                {d.qaResult.items.map((it, i) => (
                  <div key={i} className={`notice ${it.ok ? 'green' : it.severity === 'error' ? 'red' : 'amber'}`}>
                    {it.ok ? '✓ ' : '⚠ '}
                    {it.text}
                  </div>
                ))}
              </div>
            )}

            {rightTab === 'diff' && (
              <div className="stack gap10">
                <div className="subtle">
                  当前版本：<strong>V{d.currentVersionNum}</strong>（{STATUS_LABELS[d.status]}）
                </div>
                {versions.map((v) => (
                  <div key={v.id} className="notice stack gap6">
                    <div className="between">
                      <strong>V{v.versionNum}</strong>
                      <span className="subtle">{v.createdAt.slice(0, 16).replace('T', ' ')}</span>
                    </div>
                    <div>{v.diffSummary}</div>
                    <div className="between">
                      <span className="subtle">锁定快照：{v.citationSnapshot.length} 张引用</span>
                      {v.versionNum !== d.currentVersionNum && (
                        <button className="btn soft xs" onClick={() => rollbackVersion(v.versionNum)}>
                          <RotateCcw size={11} /> 回滚此版
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

import React, { useEffect, useState } from 'react'
import { Check, Plus, Sparkles, Upload, X } from 'lucide-react'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type {
  DeliverableMode,
  ExportFormat,
  Template,
  TemplateField,
  TemplateGroup,
  TemplateSection
} from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

export const TemplateModals: React.FC = () => {
  const { modal } = useAppStore()
  if (modal.type === 'tplEditor') return <TemplateEditorModal />
  if (modal.type === 'sampleImport') return <SampleImportModal />
  if (modal.type === 'habitOptimize') return <HabitOptimizeModal />
  return null
}

const TemplateEditorModal: React.FC = () => {
  const { modal, templates, closeModal, invoke, bootstrap, toast } = useAppStore()
  if (modal.type !== 'tplEditor') return null

  const existing = modal.templateId ? templates.find((t) => t.id === modal.templateId) : undefined
  const init = modal.initialDraft

  const [tab, setTab] = useState<'sections' | 'fields' | 'rules' | 'sample' | 'format' | 'checks'>('sections')
  const [name, setName] = useState(existing?.name || init?.name || '自定义配置模板')
  const [groupLine, setGroupLine] = useState<TemplateGroup>(existing?.groupLine || init?.groupLine || '交付实施')
  const [mode, setMode] = useState<DeliverableMode>(existing?.mode || init?.mode || 'doc')
  const [description, setDescription] = useState(existing?.description || init?.description || '用户自定义六要素模板')
  const [sections, setSections] = useState<TemplateSection[]>(
    existing?.sections || init?.sections || [{ title: '背景与目标', guide: '说明背景和范围', req: true }]
  )
  const [fields, setFields] = useState<TemplateField[]>(
    existing?.fields || init?.fields || [{ key: 'owner', label: '负责人', type: 'text', val: '' }]
  )
  const [rulesText, setRulesText] = useState(
    existing?.rulesText || init?.rulesText || '语言专业客观，无依据信息标【待确认】。'
  )
  const [sampleText, setSampleText] = useState(existing?.sampleText || init?.sampleText || '')
  const [formats, setFormats] = useState<ExportFormat[]>(
    existing?.formatConfig.formats || init?.formatConfig?.formats || ['docx', 'pdf', 'md', 'txt']
  )
  const [docxMaster, setDocxMaster] = useState(existing?.formatConfig.docxMaster || init?.formatConfig?.docxMaster || '')
  const [watermark, setWatermark] = useState(existing?.formatConfig.watermark || '')
  const [pdfOrient, setPdfOrient] = useState<'portrait' | 'landscape'>(
    existing?.formatConfig.pdfOrient || 'portrait'
  )
  const [toc, setToc] = useState(existing?.formatConfig.toc !== false)
  const [checksText, setChecksText] = useState((existing?.checks || init?.checks || ['结构完整', '引用准确']).join('\n'))

  const save = async () => {
    const saved = await invoke<Template>(IPC_CHANNELS.TEMPLATE_SAVE_VERSION, {
      id: existing?.id,
      name: name.trim() || '未命名模板',
      groupLine,
      mode,
      description,
      sections,
      fields,
      rulesText,
      sampleText,
      formatConfig: {
        formats: formats.length > 0 ? formats : ['docx', 'pdf', 'md', 'txt'],
        docxMaster,
        watermark,
        pdfOrient,
        toc,
        excelFreeze: mode === 'table'
      },
      checks: checksText
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
    })
    if (saved) {
      await bootstrap()
      closeModal()
      toast(`模板《${saved.name}》V${saved.versionNum} 已保存`)
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>模板六要素配置 · {name}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>

        <div className="m-body stack">
          <div className="grid3">
            <label className="field">
              <span>模板名称 *</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>所属工作线</span>
              <select value={groupLine} onChange={(e) => setGroupLine(e.target.value as TemplateGroup)}>
                {(['产品', '售前', '交付实施', '通用能力'] as const).map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>交付物形态</span>
              <select value={mode} onChange={(e) => setMode(e.target.value as DeliverableMode)}>
                <option value="doc">文档型</option>
                <option value="table">表格型</option>
                <option value="proto">原型型</option>
                <option value="ppt">PPT 演示型 (ppt-master)</option>
                <option value="gantt">计划型</option>
              </select>
            </label>
          </div>

          <div className="tabs">
            {(
              [
                ['sections', '① 章节/列结构'],
                ['fields', '② 动态输入字段'],
                ['rules', '③ 写作规则'],
                ['sample', '④ 范文样例'],
                ['format', '⑤ 导出格式与母版'],
                ['checks', '⑥ 质检清单']
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>

          {tab === 'sections' && (
            <div className="stack gap8">
              {sections.map((s, i) => (
                <div key={i} className="row gap8">
                  <span className="pill blue">{i + 1}</span>
                  <input
                    type="text"
                    value={s.title}
                    style={{ maxWidth: 220 }}
                    onChange={(e) =>
                      setSections(sections.map((x, idx) => (idx === i ? { ...x, title: e.target.value } : x)))
                    }
                  />
                  <input
                    type="text"
                    value={s.guide}
                    onChange={(e) =>
                      setSections(sections.map((x, idx) => (idx === i ? { ...x, guide: e.target.value } : x)))
                    }
                  />
                  <button
                    className="btn danger xs"
                    disabled={sections.length <= 1}
                    onClick={() => setSections(sections.filter((_, idx) => idx !== i))}
                  >
                    删
                  </button>
                </div>
              ))}
              <button
                className="btn soft sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => setSections([...sections, { title: '新章节', guide: '说明本章要点', req: false }])}
              >
                <Plus size={13} /> 添加结构项
              </button>
            </div>
          )}

          {tab === 'fields' && (
            <div className="stack gap8">
              {fields.map((f, i) => (
                <div key={i} className="grid3">
                  <input
                    type="text"
                    value={f.label}
                    placeholder="字段显示名"
                    onChange={(e) =>
                      setFields(fields.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))
                    }
                  />
                  <select
                    value={f.type}
                    onChange={(e) =>
                      setFields(
                        fields.map((x, idx) =>
                          idx === i ? { ...x, type: e.target.value as TemplateField['type'] } : x
                        )
                      )
                    }
                  >
                    <option value="text">单行文本</option>
                    <option value="number">数值</option>
                    <option value="select">下拉单选</option>
                    <option value="date">日期</option>
                  </select>
                  <input
                    type="text"
                    value={f.val || ''}
                    placeholder="默认值"
                    onChange={(e) =>
                      setFields(fields.map((x, idx) => (idx === i ? { ...x, val: e.target.value } : x)))
                    }
                  />
                </div>
              ))}
              <button
                className="btn soft sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={() =>
                  setFields([...fields, { key: `f_${Date.now()}`, label: '新字段', type: 'text', val: '' }])
                }
              >
                <Plus size={13} /> 添加动态字段
              </button>
            </div>
          )}

          {tab === 'rules' && (
            <label className="field">
              <span>写作规则与风格约束（自动注入生成提示词）</span>
              <textarea rows={6} value={rulesText} onChange={(e) => setRulesText(e.target.value)} />
            </label>
          )}

          {tab === 'sample' && (
            <label className="field">
              <span>脱敏范文样例（Few-shot 参考）</span>
              <textarea rows={6} value={sampleText} onChange={(e) => setSampleText(e.target.value)} />
            </label>
          )}

          {tab === 'format' && (
            <div className="stack gap10">
              <div className="row wrap gap10">
                <span className="subtle">启用导出格式：</span>
                {(['docx', 'xlsx', 'pdf', 'pptx', 'md', 'txt', 'html'] as ExportFormat[]).map((fmt) => (
                  <label key={fmt} className="row gap4" style={{ fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={formats.includes(fmt)}
                      onChange={(e) =>
                        setFormats(
                          e.target.checked ? [...formats, fmt] : formats.filter((x) => x !== fmt)
                        )
                      }
                    />
                    .{fmt}
                  </label>
                ))}
              </div>
              <div className="grid2">
                <label className="field">
                  <span>绑定参考样式母版 (.docx / .pptx)</span>
                  <input type="text" value={docxMaster} onChange={(e) => setDocxMaster(e.target.value)} />
                </label>
                <label className="field">
                  <span>PDF 页眉水印文本</span>
                  <input type="text" value={watermark} onChange={(e) => setWatermark(e.target.value)} />
                </label>
              </div>
              <div className="grid2">
                <label className="field">
                  <span>PDF 纸张方向</span>
                  <select
                    value={pdfOrient}
                    onChange={(e) => setPdfOrient(e.target.value as 'portrait' | 'landscape')}
                  >
                    <option value="portrait">A4 纵向</option>
                    <option value="landscape">A4 横向（推荐表格/PPT）</option>
                  </select>
                </label>
                <label className="row gap6" style={{ paddingTop: 22 }}>
                  <input type="checkbox" checked={toc} onChange={(e) => setToc(e.target.checked)} />
                  Word 导出自动生成目录（TOC）
                </label>
              </div>
            </div>
          )}

          {tab === 'checks' && (
            <label className="field">
              <span>自动质检清单（每行一条规则）</span>
              <textarea rows={6} value={checksText} onChange={(e) => setChecksText(e.target.value)} />
            </label>
          )}
        </div>

        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" onClick={save}>
            保存为新版本 (V{(existing?.versionNum || 0) + 1})
          </button>
        </div>
      </div>
    </div>
  )
}

const SampleImportModal: React.FC = () => {
  const { closeModal, setModal, invoke, bootstrap, toast } = useAppStore()
  const [step, setStep] = useState<1 | 2>(1)
  const [filePath, setFilePath] = useState('')
  const [fileName, setFileName] = useState('')
  const [rawText, setRawText] = useState('')
  const [bindMaster, setBindMaster] = useState(true)
  const [autoMask, setAutoMask] = useState(true)
  const [parsed, setParsed] = useState<Partial<Template> | null>(null)
  const [parsing, setParsing] = useState(false)

  const pickFile = async () => {
    const res = await invoke<{ canceled: boolean; path: string | null }>(IPC_CHANNELS.APP_PICK_FILE)
    if (res && !res.canceled && res.path) {
      setFilePath(res.path)
      setFileName(res.path.split(/[\\/]/).pop() || res.path)
    }
  }

  const runParse = async () => {
    if (!filePath && !rawText.trim()) {
      toast('请先选择本地样例文件、点击演示样例或粘贴样例内容')
      return
    }
    setParsing(true)
    const draft = await invoke<Partial<Template>>(IPC_CHANNELS.TEMPLATE_PARSE_SAMPLE, {
      filePath: filePath || undefined,
      fileName: fileName || undefined,
      rawText: rawText || undefined,
      bindMaster,
      autoMask
    })
    setParsing(false)
    if (draft) {
      setParsed(draft)
      setStep(2)
    }
  }

  const saveParsed = async () => {
    if (!parsed) return
    const saved = await invoke<Template>(IPC_CHANNELS.TEMPLATE_SAVE_VERSION, parsed)
    if (saved) {
      await bootstrap()
      closeModal()
      toast(`已保存 AI 解析模板《${saved.name}》`)
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>{step === 1 ? '导入样例 · AI 自动解析生成模板' : 'AI 解析结果预览 · 确认六要素模板'}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>

        <div className="m-body stack">
          {step === 1 ? (
            <>
              <div className="notice blue">
                导入任意 1 份标杆文档（支持 <strong>Word / Excel / PDF / MD / TXT</strong>
                ）或粘贴样例内容，自动拆解<strong>模板六要素</strong>并脱敏提取范文。
              </div>
              <div className="card card-pad stack gap10" style={{ background: '#f9fbff' }}>
                <div className="row gap8 wrap">
                  <button className="btn solid sm" onClick={pickFile}>
                    <Upload size={14} /> 选择本地样例文件
                  </button>
                  <span className="subtle">
                    {fileName ? `已选中：${fileName}` : '支持 .docx / .xlsx / .pdf / .md / .txt'}
                  </span>
                </div>
                <label className="field">
                  <span>样例正文 / 结构预览（也可直接粘贴样例文本）</span>
                  <textarea
                    rows={6}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="选择文件后将自动解析内容，或直接粘贴文档大纲、表头列与正文片段…"
                  />
                </label>
              </div>
              <div className="row wrap gap14">
                <label className="row gap6" style={{ fontSize: 12.5 }}>
                  <input type="checkbox" checked={bindMaster} onChange={(e) => setBindMaster(e.target.checked)} />
                  绑定原文件为导出样式母版（继承页眉/字体/列宽）
                </label>
                <label className="row gap6" style={{ fontSize: 12.5 }}>
                  <input type="checkbox" checked={autoMask} onChange={(e) => setAutoMask(e.target.checked)} />
                  自动脱敏样例中的客户名与人名后再生成范文
                </label>
              </div>
            </>
          ) : (
            parsed && (
              <>
                <div className="notice green">
                  已从样例「{fileName || '粘贴文本'}」成功解析出完整六要素模板：
                </div>
                <div className="grid3">
                  <div className="card card-pad">
                    <div className="subtle">模板名称</div>
                    <strong>{parsed.name}</strong>
                  </div>
                  <div className="card card-pad">
                    <div className="subtle">识别形态 & 工作线</div>
                    <div className="row gap6" style={{ marginTop: 4 }}>
                      <span className="pill blue">{parsed.mode}</span>
                      <span className="pill">{parsed.groupLine}</span>
                    </div>
                  </div>
                  <div className="card card-pad">
                    <div className="subtle">导出格式</div>
                    <div className="subtle" style={{ marginTop: 4 }}>
                      {(parsed.formatConfig?.formats || []).map((x) => x.toUpperCase()).join(' / ')}
                    </div>
                  </div>
                </div>
                <div className="grid2">
                  <div className="card card-pad stack gap6">
                    <strong>① 解析出的章节/表头列（{(parsed.sections || []).length} 项）</strong>
                    {(parsed.sections || []).map((s, i) => (
                      <div key={i} className="row gap6" style={{ fontSize: 12.5 }}>
                        <span className="pill blue">{i + 1}</span>
                        <strong>{s.title}</strong>
                      </div>
                    ))}
                  </div>
                  <div className="card card-pad stack gap8">
                    <div>
                      <strong>③ 归纳的写作规则</strong>
                      <div className="notice" style={{ marginTop: 4 }}>
                        {parsed.rulesText}
                      </div>
                    </div>
                    <div>
                      <strong>⑥ 自动生成的质检清单</strong>
                      <div className="subtle" style={{ marginTop: 4 }}>
                        {(parsed.checks || []).map((c, i) => (
                          <div key={i}>✓ {c}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )
          )}
        </div>

        <div className="m-foot">
          {step === 1 ? (
            <>
              <button className="btn" onClick={closeModal}>
                取消
              </button>
              <button className="btn solid" disabled={parsing} onClick={runParse}>
                <Sparkles size={14} /> {parsing ? '正在解析六要素…' : '开始解析 →'}
              </button>
            </>
          ) : (
            <>
              <button className="btn" onClick={() => setStep(1)}>
                ← 重新选择
              </button>
              <button
                className="btn soft"
                onClick={() => setModal({ type: 'tplEditor', initialDraft: parsed || undefined })}
              >
                进入六要素微调
              </button>
              <button className="btn solid" onClick={saveParsed}>
                <Check size={14} /> 保存模板
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const HabitOptimizeModal: React.FC = () => {
  const { closeModal, invoke, bootstrap, toast } = useAppStore()
  const [suggestions, setSuggestions] = useState<
    Array<{
      templateId: string
      templateName: string
      feedbackCount: number
      hotSections: string[]
      suggestedRuleAddition: string
      suggestedCheckAddition: string
    }>
  >([])

  useEffect(() => {
    invoke<typeof suggestions>(IPC_CHANNELS.TEMPLATE_GET_HABIT_SUGGESTIONS).then((res) => {
      if (res) setSuggestions(res)
    })
  }, [])

  const apply = async (s: (typeof suggestions)[number]) => {
    await invoke(IPC_CHANNELS.TEMPLATE_APPLY_HABIT_SUGGESTION, {
      templateId: s.templateId,
      ruleAddition: s.suggestedRuleAddition,
      checkAddition: s.suggestedCheckAddition
    })
    await bootstrap()
    closeModal()
    toast(`已采纳习惯优化建议，模板《${s.templateName}》已自动升级新版本`)
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>基于修改习惯的模板优化建议</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice blue">
            系统自动统计创作工作室中人工修订幅度 ≥ 20% 的高频章节，提炼写作规则与质检增强建议（采纳后升级模板版本，不影响历史交付物）。
          </div>
          {suggestions.length === 0 ? (
            <div className="notice">
              暂无待采纳的习惯优化建议。当你在创作工作室中对同一模板生成的草稿持续进行人工修订后，系统将自动统计高频改动章节并在此生成规则升级建议。
            </div>
          ) : (
            suggestions.map((s) => (
              <div key={s.templateId} className="card card-pad stack gap8">
                <div className="between">
                  <strong>{s.templateName}</strong>
                  <span className="pill purple">累计高频修改 {s.feedbackCount} 次</span>
                </div>
                <div className="subtle">热点章节：{s.hotSections.join('、')}</div>
                <div className="notice">{s.suggestedRuleAddition}</div>
                <div className="between">
                  <span className="subtle">新增质检：{s.suggestedCheckAddition}</span>
                  <button className="btn solid sm" onClick={() => apply(s)}>
                    一键采纳升级版本
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}

import React, { useEffect, useState } from 'react'
import { Check, Download, FolderSearch, Plus, Search, Shield, X } from 'lucide-react'
import { baseUrl, canReuseKey, cloudConfigIssue, cloudProtocols, isCloudProtocol } from '@shared/cloud-model'
import { DEFAULT_EXCLUDE_RULES } from '@shared/source-exclusions'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type {
  ExportFormat,
  GlobalSearchResult,
  KnowledgeTier,
  PlanPriority,
  PlanStatus,
  PreviewScanResult,
  Product,
  Project,
  PromotePreview,
  ProviderType,
  WatchMode,
  WorkLine
} from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'
import { CompositionDialog, OrganizeDialog } from './LibraryDialogs'
import { ArchiveDesk } from './ArchiveDesk'
import { CancelJobButton } from './CancelJobButton'
import { isActive, useSourceJobs } from '../stores/sourceJobs'
import { useArchive } from '../stores/archive'
import { KnowledgeModals } from './KnowledgeModals'
import { DocClassifyModal } from './DocClassifyModal'
import { PlanExtractModal } from './PlanExtractModal'
import { PersonalKnowledgeModal } from './PersonalKnowledge'
import { OnboardingModal } from './OnboardingModal'
import { TemplateModals } from './TemplateModals'
import { WizardModal } from './WizardModal'

export const ModalsRoot: React.FC = () => {
  const { modal } = useAppStore()
  if (modal.type === 'none') return null
  if (modal.type === 'onboarding') return <OnboardingModal />
  if (modal.type === 'wizard') return <WizardModal />
  if (modal.type === 'tplEditor' || modal.type === 'sampleImport' || modal.type === 'habitOptimize') {
    return <TemplateModals />
  }
  if (
    modal.type === 'curateSource' ||
    modal.type === 'unbindToMixed' ||
    modal.type === 'confirmCard' ||
    modal.type === 'batchConfirmCards' ||
    modal.type === 'editCard' ||
    modal.type === 'docViewer'
  ) {
    return <KnowledgeModals />
  }
  if (modal.type === 'docClassify') return <DocClassifyModal />
  if (modal.type === 'planExtract') return <PlanExtractModal />
  if (modal.type === 'archive') return <ArchiveDesk key={modal.sourceId} sourceId={modal.sourceId} />
  if (modal.type === 'search') return <GlobalSearchModal />
  if (modal.type === 'quickModel') return <QuickModelModal />
  if (modal.type === 'addProvider') return <ProviderModal key={modal.providerId} providerId={modal.providerId} />
  if (modal.type === 'newProject') return <NewProjectModal />
  if (modal.type === 'folderScan') return <FolderScanModal />
  if (modal.type === 'organize') return <OrganizeDialog />
  if (modal.type === 'compose') return <CompositionDialog kind={modal.kind} ids={modal.ids} />
  if (modal.type === 'extractPersonal') return <PersonalKnowledgeModal />
  if (modal.type === 'promote') return <PromoteModal />
  if (modal.type === 'export') return <ExportDeliverableModal />
  if (modal.type === 'planTask') return <PlanTaskModal />
  if (modal.type === 'planExport') return <PlanExportModal />
  if (modal.type === 'newTodo') return <NewTodoModal />
  if (modal.type === 'weeklyReport') return <WeeklyReportModal />
  return null
}

const GlobalSearchModal: React.FC = () => {
  const { closeModal, openProject, openStudio, setPage, setModal, invoke } = useAppStore()
  const [query, setQuery] = useState('')
  const [res, setRes] = useState<GlobalSearchResult | null>(null)

  useEffect(() => {
    const t = setTimeout(async () => {
      if (!query.trim()) {
        setRes(null)
        return
      }
      const data = await invoke<GlobalSearchResult>(IPC_CHANNELS.APP_GLOBAL_SEARCH, { query })
      if (data) setRes(data)
    }, 180)
    return () => clearTimeout(t)
  }, [query])

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <div className="row flex1">
            <Search size={16} />
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="全局检索项目、三层知识（支持中文分词）、交付物与模板…"
              style={{ border: 'none', boxShadow: 'none', padding: 0 }}
            />
          </div>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          {!res ? (
            <div className="subtle">输入关键词开始本地 SQLite + FTS5 实时检索…</div>
          ) : (
            <>
              {res.projects.length > 0 && (
                <div className="stack gap6">
                  <span className="subtle">项目 ({res.projects.length})</span>
                  {res.projects.map((p) => (
                    <div key={p.id} className="lrow" style={{ cursor: 'pointer' }} onClick={() => openProject(p.id)}>
                      <span className="proj-dot" style={{ background: p.color }} />
                      <strong>{p.name}</strong>
                      <span className="pill">{p.line}</span>
                    </div>
                  ))}
                </div>
              )}
              {res.deliverables.length > 0 && (
                <div className="stack gap6">
                  <span className="subtle">交付物 ({res.deliverables.length})</span>
                  {res.deliverables.map((d) => (
                    <div key={d.id} className="lrow" style={{ cursor: 'pointer' }} onClick={() => openStudio(d.id)}>
                      <span className="pill blue">{d.mode}</span>
                      <strong>{d.title}</strong>
                    </div>
                  ))}
                </div>
              )}
              {res.cards.length > 0 && (
                <div className="stack gap6">
                  <span className="subtle">三层知识卡片 ({res.cards.length})</span>
                  {res.cards.map((c) => (
                    <div key={c.id} className="lrow" style={{ cursor: 'pointer' }} onClick={() => setPage('kb')}>
                      <span className="pill">{c.cardType}</span>
                      <div className="col flex1">
                        <strong>{c.title}</strong>
                        <span className="subtle ellipsis">{c.originLabel}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {res.templates.length > 0 && (
                <div className="stack gap6">
                  <span className="subtle">六要素模板 ({res.templates.length})</span>
                  {res.templates.map((t) => (
                    <div
                      key={t.id}
                      className="lrow"
                      style={{ cursor: 'pointer' }}
                      onClick={() => setModal({ type: 'wizard', templateId: t.id })}
                    >
                      <span className="pill purple">{t.groupLine}</span>
                      <strong>{t.name}</strong>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const QuickModelModal: React.FC = () => {
  const { providers, closeModal, setPage, invoke, bootstrap, toast } = useAppStore()
  const switchModel = async (id: string) => {
    await invoke(IPC_CHANNELS.MODEL_SET_DEFAULT, { id })
    await bootstrap()
    closeModal()
    toast('已切换默认模型引擎')
  }
  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>快速切换默认模型引擎</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          {providers.map((p) => (
            <div key={p.id} className="card card-pad between">
              <div className="col gap4">
                <strong>{p.name}</strong>
                <span className="subtle">{p.config.desc || p.config.endpoint}</span>
              </div>
              {p.isDefault ? (
                <span className="pill blue">当前默认</span>
              ) : (
                <button className="btn soft sm" onClick={() => switchModel(p.id)}>
                  切换使用
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="m-foot">
          <button className="btn" onClick={() => setPage('settings')}>
            进入详细模型与路由设置
          </button>
        </div>
      </div>
    </div>
  )
}

const ProviderModal: React.FC<{ providerId?: string }> = ({ providerId }) => {
  const { providers, closeModal, invoke, bootstrap, toast } = useAppStore()
  const existing = providers.find(p => p.id === providerId)
  const [name, setName] = useState(existing?.name || '')
  const [type, setType] = useState<ProviderType>(existing?.type || 'openai')
  const [binPath, setBinPath] = useState('')
  const [endpoint, setEndpoint] = useState(existing?.config.endpoint || '')
  const [model, setModel] = useState(existing?.config.model || '')
  const [apiKey, setApiKey] = useState('')
  const [maskEnabled, setMaskEnabled] = useState(existing?.maskEnabled ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const cloud = isCloudProtocol(type)
  const cli = type === 'ccr' || type === 'codex'
  const reuse = canReuseKey(existing, type, endpoint)
  const example = !existing && type === 'openai' && !endpoint && !model && !apiKey

  const submit = async () => {
    if (saving) return
    if (!name.trim()) return setError('请填写模型显示名称')
    if (type === 'ollama' && (!endpoint.trim() || !model.trim())) return setError('请填写 Ollama 地址和模型 ID')
    if (cloud) {
      const issue = cloudConfigIssue(baseUrl(endpoint), model)
      if (issue) return setError(issue)
      if (!apiKey.trim() && !reuse) return setError('请填写 API Key')
    }
    setSaving(true)
    const saved = await invoke(IPC_CHANNELS.MODEL_UPSERT_PROVIDER, {
      id: providerId, name: name.trim(), type,
      config: cli ? { binPath: binPath.trim() } : { endpoint: baseUrl(endpoint), model: model.trim() },
      apiKey: cloud ? apiKey.trim() || undefined : undefined,
      maskEnabled: cloud && maskEnabled
    })
    if (!saved) {
      setSaving(false)
      return
    }
    await bootstrap()
    closeModal()
    toast(`已${existing ? '更新' : '新增'}模型「${name.trim()}」`)
  }

  return (
    <div className="modal-backdrop" onClick={() => !saving && closeModal()}>
      <form className="modal-box" onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); void submit() }} onChange={() => setError('')}>
        <div className="m-head">
          <h2>{existing ? '编辑模型' : '新增模型'}</h2>
          <button type="button" className="btn ghost sm" disabled={saving} onClick={closeModal}><X size={16} /></button>
        </div>
        <div className="m-body stack">
          <div className="grid2">
            <label className="field">
              <span>显示名称 *</span>
              <input type="text" value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder="如：我的推理模型" />
            </label>
            <label className="field">
              <span>协议类型</span>
              <select value={type} onChange={e => {
                setType(e.target.value as ProviderType)
                setApiKey('')
                setBinPath('')
                setEndpoint('')
                setModel('')
              }}>
                {Object.entries(cloudProtocols).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                {!existing && <>
                  <option value="ollama">本地 Ollama</option>
                  <option value="ccr">本地 Claude Code CLI</option>
                  <option value="codex">本地 Codex CLI</option>
                </>}
              </select>
            </label>
          </div>
          {cli ? (
            <label className="field">
              <span>{type === 'ccr' ? 'Claude Code' : 'Codex'} 可执行路径（留空自动探测）</span>
              <input type="text" value={binPath} onChange={e => setBinPath(e.target.value)} placeholder="可执行文件的绝对路径" />
            </label>
          ) : <>
            {cloud && <div className="between wrap gap6">
              <span className="subtle">请使用服务商提供的接口地址和模型 ID。</span>
              {example && <button type="button" className="btn soft xs" onClick={() => {
                if (!name) setName('DeepSeek V3')
                setEndpoint('https://api.deepseek.com/v1')
                setModel('deepseek-chat')
                setError('')
              }}>填入 DeepSeek 示例</button>}
            </div>}
            <label className="field">
              <span>API Base URL *</span>
              <input type="text" value={endpoint} onChange={e => setEndpoint(e.target.value)}
                placeholder={type === 'openai' ? 'https://api.example.com/v1' : type === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.example.com'} />
            </label>
            <label className="field">
              <span>模型 ID *</span>
              <input type="text" value={model} onChange={e => setModel(e.target.value)} placeholder="服务商提供的模型标识" />
            </label>
            {cloud && <>
              <label className="field">
                <span>API Key {reuse ? '（已保存，留空沿用）' : '*'}</span>
                <input type="password" autoComplete="new-password" value={apiKey} onChange={e => setApiKey(e.target.value)}
                  placeholder={reuse ? '填写新密钥可替换原密钥' : '仅保存在本机，加密存储'} />
                {existing?.hasApiKey && !reuse && <span className="subtle">协议或地址已变更，请重新填写密钥。</span>}
              </label>
              <label className="row gap6">
                <input type="checkbox" checked={maskEnabled} onChange={e => setMaskEnabled(e.target.checked)} />
                启用云端发送前自动脱敏与流式还原
              </label>
            </>}
          </>}
          {error && <div className="notice amber" role="alert">{error}</div>}
        </div>
        <div className="m-foot">
          <button type="button" className="btn" disabled={saving} onClick={closeModal}>取消</button>
          <button type="submit" className="btn solid" disabled={saving}>{saving ? '保存中…' : '保存模型'}</button>
        </div>
      </form>
    </div>
  )
}

const PROJECT_COLORS = [
  { hex: '#4361ee', label: '品牌蓝' },
  { hex: '#0d9468', label: '翡翠绿' },
  { hex: '#7c3aed', label: '紫罗兰' },
  { hex: '#0891b2', label: '青蓝色' },
  { hex: '#d97706', label: '琥珀橙' },
  { hex: '#dc2626', label: '珊瑚红' }
] as const

const NewProjectModal: React.FC = () => {
  const { products, closeModal, openProject, invoke, bootstrap, toast } = useAppStore()
  const [name, setName] = useState('')
  const [line, setLine] = useState<WorkLine>('交付实施')
  const [productId, setProductId] = useState(products[0]?.id || '')
  const [creatingProduct, setCreatingProduct] = useState(products.length === 0)
  const [newProductName, setNewProductName] = useState('')
  const [color, setColor] = useState<string>(PROJECT_COLORS[0].hex)
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async () => {
    if (!name.trim()) return toast('请填写项目名称')
    setSubmitting(true)

    let resolvedProductId: string | null = productId || null
    if (creatingProduct && newProductName.trim()) {
      const createdProd = await invoke<Product>(IPC_CHANNELS.PRODUCT_CREATE, {
        name: newProductName.trim(),
        currentVersion: 'V1.0',
        description: ''
      })
      if (!createdProd) {
        setSubmitting(false)
        return
      }
      resolvedProductId = createdProd.id
    }

    const created = await invoke<Project>(IPC_CHANNELS.PROJECT_CREATE, {
      name: name.trim(),
      line,
      productId: resolvedProductId,
      color,
      description
    })
    setSubmitting(false)
    if (created) {
      await bootstrap()
      openProject(created.id)
      toast(`已创建项目《${created.name}》`)
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>新建项目空间</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <label className="field">
            <span>项目名称 *</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="请输入项目名称"
            />
          </label>
          <div className="grid2">
            <label className="field">
              <span>工作流剧本</span>
              <select value={line} onChange={(e) => setLine(e.target.value as WorkLine)}>
                <option value="交付实施">交付实施</option>
                <option value="售前">售前</option>
                <option value="产品">产品</option>
              </select>
            </label>
            <div className="field">
              <div className="between">
                <span>关联标准产品线</span>
                {products.length > 0 && (
                  <button
                    type="button"
                    className="btn ghost xs"
                    onClick={() => {
                      setCreatingProduct(!creatingProduct)
                      setNewProductName('')
                    }}
                  >
                    {creatingProduct ? '选择已有产品线' : '+ 新增产品线'}
                  </button>
                )}
              </div>
              {creatingProduct ? (
                <input
                  type="text"
                  value={newProductName}
                  onChange={(e) => setNewProductName(e.target.value)}
                  placeholder="输入新标准产品线名称（留空则不关联）"
                />
              ) : (
                <select value={productId} onChange={(e) => setProductId(e.target.value)}>
                  <option value="">不关联</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="field">
            <span>标识色</span>
            <div className="row wrap gap8">
              {PROJECT_COLORS.map((c) => {
                const selected = color === c.hex
                return (
                  <button
                    key={c.hex}
                    type="button"
                    className="btn sm"
                    onClick={() => setColor(c.hex)}
                    style={{
                      borderColor: selected ? c.hex : 'var(--border-strong)',
                      background: selected ? `${c.hex}14` : '#fff',
                      color: selected ? c.hex : 'var(--text)',
                      fontWeight: selected ? 600 : 500
                    }}
                  >
                    <span
                      style={{
                        width: 11,
                        height: 11,
                        borderRadius: '50%',
                        background: c.hex,
                        display: 'inline-block',
                        flexShrink: 0,
                        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.12)'
                      }}
                    />
                    {c.label}
                  </button>
                )
              })}
            </div>
          </div>

          <label className="field">
            <span>项目简述</span>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" disabled={submitting} onClick={submit}>
            {submitting ? '正在创建…' : '创建项目'}
          </button>
        </div>
      </div>
    </div>
  )
}

const FolderScanModal: React.FC = () => {
  const {
    modal,
    projects,
    products,
    setModal,
    closeModal,
    setPage,
    setKbTab,
    invoke,
    bootstrap,
    toast
  } = useAppStore()
  const presetProj = modal.type === 'folderScan' ? modal.projectId : undefined

  const [rootPath, setRootPath] = useState('')
  const [name, setName] = useState('')
  const [tier, setTier] = useState<KnowledgeTier | 'mixed'>(presetProj ? 'project' : 'mixed')
  const [useAi, setUseAi] = useState(true)
  const [autoMatch, setAutoMatch] = useState(true)
  const [autoCreate, setAutoCreate] = useState(false)
  const [autoExtract, setAutoExtract] = useState(false)
  const [projectId, setProjectId] = useState(presetProj || projects[0]?.id || '')
  const [productId, setProductId] = useState(products[0]?.id || '')
  const [newProductName, setNewProductName] = useState('')
  const [creatingProduct, setCreatingProduct] = useState(products.length === 0)
  const [watchMode, setWatchMode] = useState<WatchMode>('realtime')
  const [skipArchived, setSkipArchived] = useState(true)
  const [excludeRules, setExcludeRules] = useState<string>(DEFAULT_EXCLUDE_RULES)
  const [pptOcr, setPptOcr] = useState(false)
  const [ocrSupport, setOcrSupport] = useState<{ supported: boolean; warnings: string[]; platform: string } | null>(null)
  const [ocrChecking, setOcrChecking] = useState(true)
  const [ocrInstalling, setOcrInstalling] = useState(false)
  const checkOcr = async () => {
    setOcrChecking(true)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 240; canvas.height = 80
      const ctx = canvas.getContext('2d')
      if (!ctx) { setOcrSupport(null); return }
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 240, 80)
      ctx.fillStyle = 'black'; ctx.font = '32px sans-serif'; ctx.fillText('OCR 123', 10, 50)
      const result = await invoke<{ supported: boolean; warnings: string[]; platform: string }>(IPC_CHANNELS.PPT_OCR_DETECT, { sample: canvas.toDataURL('image/png') })
      setOcrSupport(result ?? null)
    } catch { setOcrSupport(null) } finally { setOcrChecking(false) }
  }
  const installOcr = async () => { if (!window.confirm('将使用 Homebrew 下载并安装 Tesseract 及语言包。是否继续？')) return; setOcrInstalling(true); try { const result = await invoke<{ installed: boolean }>(IPC_CHANNELS.PPT_OCR_INSTALL, {}); if (result?.installed) await checkOcr() } catch { toast('OCR 安装失败，请查看日志或使用官方安装指南') } finally { setOcrInstalling(false) } }
  React.useEffect(() => { void checkOcr() }, [])

  const [preview, setPreview] = useState<PreviewScanResult | null>(null)
  const [scanning, setScanning] = useState(false)

  const [previewing, setPreviewing] = useState(false)
  const [requestId, setRequestId] = useState('')
  // 预览与挂载首扫都按 requestId 找任务；挂载首扫是静默扫描（不进右下角队列），
  // 但弹窗内仍要展示进度与取消按钮，故同时检索 silent 列表。
  const active = useSourceJobs(s =>
    s.jobs.find(j => j.requestId === requestId && isActive(j)) ||
    s.silent.find(j => j.requestId === requestId && isActive(j)))
  const pending = scanning || previewing

  const runPreview = async (path: string) => {
    if (!path || pending) return
    const id = crypto.randomUUID()
    setRequestId(id)
    setPreviewing(true)
    setPreview(null)
    const p = await invoke<PreviewScanResult>(IPC_CHANNELS.SOURCE_PREVIEW_SCAN, {
      rootPath: path, requestId: id, recursive: true, excludeRules, skipArchived
    })
    setPreviewing(false)
    if (p) setPreview(p)
  }

  const pickDirectory = async () => {
    const res = await invoke<{ canceled: boolean; path: string | null }>(IPC_CHANNELS.APP_PICK_DIRECTORY)
    if (res && !res.canceled && res.path) {
      setRootPath(res.path)
      setName(res.path.split(/[\\/]/).filter(Boolean).pop() || '本地资料目录')
      await runPreview(res.path)
    }
  }

  const startScan = async () => {
    if (!rootPath.trim() || !name.trim()) return toast('请选择或填写本地文件夹路径与资料源名称')
    if (tier === 'mixed' && useArchive.getState().busy) return toast('请先完成或暂停当前整理任务')
    if (tier === 'project' && !projectId) return toast('请先新建一个项目空间，再挂载项目客户层目录')
    setScanning(true)

    let resolvedProductId: string | null = tier === 'product' ? productId || null : null
    if (tier === 'product' && creatingProduct) {
      if (!newProductName.trim()) {
        setScanning(false)
        return toast('请输入要关联的新标准产品线名称')
      }
      const createdProd = await invoke<Product>(IPC_CHANNELS.PRODUCT_CREATE, {
        name: newProductName.trim(),
        currentVersion: 'V1.0',
        description: ''
      })
      if (!createdProd) {
        setScanning(false)
        return
      }
      resolvedProductId = createdProd.id
    }

    const id = crypto.randomUUID()
    setRequestId(id)
    const res = await invoke<{
      source: { id: string; mixed?: boolean }
      alreadyMounted?: boolean
      report: { totalScanned: number; keyFilesCount: number; noiseFilesCount: number }
    }>(IPC_CHANNELS.SOURCE_CREATE, {
      requestId: id,
      name: name.trim(),
      rootPath: rootPath.trim(),
      tier,
      projectId: tier === 'project' ? projectId : null,
      productId: resolvedProductId,
      recursive: true,
      watchMode,
      pptOcr, useAi, autoMatch, autoCreate, autoExtract,
      excludeRules, skipArchived,
      extractMode: 'catalog_only'
    })
    setScanning(false)
    // Once the worker starts scanning, the mount exists even if the scan
    // is cancelled. Return to that source rather than offering to add it twice.
    if (!res) {
      const jobs = useSourceJobs.getState()
      const job = [...jobs.jobs, ...jobs.silent].find(j => j.requestId === id)
      if (job?.sourceId && useAppStore.getState().modal === modal) {
        closeModal()
        setKbTab('sources')
        setPage('kb')
      }
      return
    }
    await bootstrap()
    if (res.alreadyMounted) {
      toast('目录已挂载，已跳过重复添加')
      if (useAppStore.getState().modal === modal) {
        setKbTab('sources')
        setPage('kb')
        if (res.source.mixed) useArchive.getState().open(res.source.id)
        else closeModal()
      }
      return
    }
    if (useAppStore.getState().modal === modal) {
      setKbTab('sources')
      setPage('kb')
      if (tier === 'mixed') return useArchive.getState().open(res.source.id, {action:'scan'})
      setModal({ type: 'curateSource', sourceId: res.source.id })
    } else if (tier === 'mixed') {
      void useArchive.getState().run(res.source.id, {action:'scan'})
      return
    }
    toast(
      `目录编目完成（共 ${res.report.totalScanned} 份）：已识别 ${res.report.keyFilesCount} 份核心文档，自动过滤 ${res.report.noiseFilesCount} 份原始数据/低价值文件，请点击「整理与提炼」精选入库`
    )
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>指定本地目录 · 批量扫描建库</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            {pending ? '后台继续' : <X size={16} />}
          </button>
        </div>
        <fieldset className="m-body stack" style={{ border: 0, minWidth: 0 }} disabled={scanning}>
          <div className="notice blue">
            直接调用 macOS / Windows 原生文件夹选择器，递归解析 Word / Excel / PPT / PDF / MD / TXT 与多语言源码，按
            SHA-256 指纹增量提炼，<strong>绝不修改或移动用户原文件</strong>。
          </div>
          <div className="row gap8">
            <label className="field flex1">
              <span>本地文件夹路径 *</span>
              <input
                type="text"
                value={rootPath}
                disabled={previewing}
                onChange={(e) => { setPreview(null); setRootPath(e.target.value) }}
                onBlur={e => {
                  if (!e.relatedTarget?.closest('button')) void runPreview(rootPath.trim())
                }}
                placeholder="点击右侧按钮选择本机任意目录…"
              />
            </label>
            <button className="btn soft" style={{ marginTop: 19 }} disabled={pending} onClick={pickDirectory}>
              <FolderSearch size={14} /> 浏览本机文件夹…
            </button>
          </div>
          <div className="grid3">
            <label className="field">
              <span>资料源名称 *</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>挂载方式</span>
              <select value={tier} onChange={(e) => setTier(e.target.value as KnowledgeTier | 'mixed')}>
                <option value="mixed">整理与提炼 · 混合工作目录</option>
                <option value="project">项目客户层（严格隔离）</option>
                <option value="product">产品标准层</option>
                <option value="personal">个人通用层</option>
              </select>
            </label>
            {tier === 'project' ? (
              <label className="field">
                <span>关联项目</span>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : tier === 'product' ? (
              <div className="field">
                <div className="between">
                  <span>关联标准产品 *</span>
                  {products.length > 0 && (
                    <button
                      type="button"
                      className="btn ghost xs"
                      onClick={() => {
                        setCreatingProduct(!creatingProduct)
                        setNewProductName('')
                      }}
                    >
                      {creatingProduct ? '选择已有' : <><Plus size={11} /> 新增</>}
                    </button>
                  )}
                </div>
                {creatingProduct ? (
                  <input
                    type="text"
                    value={newProductName}
                    onChange={(e) => setNewProductName(e.target.value)}
                    placeholder="输入新标准产品线名称"
                  />
                ) : (
                  <select value={productId} onChange={(e) => setProductId(e.target.value)}>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : <div className="subtle" style={{alignSelf:'center'}}>{tier === 'mixed'
              ? '允许同一目录归入多个产品、售前和实施空间。未确定归属的文件暂不入库。' : '请仅挂载可跨项目使用的个人资料。'}</div>}
          </div>
          {tier === 'mixed' && <div className="sub-panel stack gap8">
            <strong>整理与提炼策略</strong>
            <label className="row gap6"><input type="checkbox" checked={useAi} onChange={e=>setUseAi(e.target.checked)}/>
              使用知识提炼模型辅助识别（发送相对路径与正文摘要，关闭后仅在本机按规则归档）</label>
            <div className="row gap8 wrap">
              <label className="row gap6"><input type="checkbox" checked={autoMatch} onChange={e=>setAutoMatch(e.target.checked)}/>高可信匹配自动归档</label>
              <label className="row gap6"><input type="checkbox" checked={autoCreate} onChange={e=>setAutoCreate(e.target.checked)}/>高可信新空间自动创建</label>
              <label className="row gap6"><input type="checkbox" checked={autoExtract} onChange={e=>setAutoExtract(e.target.checked)}/>自动提炼已归档关键文档</label>
            </div>
            <span className="subtle">新空间默认只生成档案草稿。自动提炼会读取关键文档正文，并沿用以上模型选择。</span>
          </div>}
          <div className="grid2">
            <div className="field">
              <div className="between">
                <label htmlFor="source-exclusions">排除规则</label>
                <button className="btn ghost xs" disabled={previewing || (skipArchived && excludeRules === DEFAULT_EXCLUDE_RULES)}
                  onClick={() => { setExcludeRules(DEFAULT_EXCLUDE_RULES); setSkipArchived(true); setPreview(null) }}>恢复默认</button>
              </div>
              <textarea id="source-exclusions" rows={3} spellCheck={false} value={excludeRules}
                disabled={previewing} onChange={e => { setExcludeRules(e.target.value); setPreview(null) }} />
              <span className="subtle">默认跳过 _tmp、.claude 等临时目录和 AI 工具文件。规则使用 .gitignore 语法，以逗号或换行分隔。</span>
            </div>
            <div className="stack gap8">
              <label className="field">
                <span>同步策略</span>
                <select value={watchMode} onChange={(e) => setWatchMode(e.target.value as WatchMode)}>
                  <option value="realtime">实时监听变更（chokidar 防抖）</option>
                  <option value="manual">仅手动触发</option>
                </select>
              </label>
              <label className="row gap6">
                <input type="checkbox" checked={skipArchived} disabled={previewing}
                  onChange={e => { setSkipArchived(e.target.checked); setPreview(null) }} />
                跳过归档目录
              </label>
              <span className="subtle">按子目录名识别，如「项目资料归档」「Archived-2024」。预览时可核对跳过的目录。</span>
            </div>
          </div>
          <label className="row gap6 subtle">
            <input type="checkbox" checked={pptOcr} onChange={e => setPptOcr(e.target.checked)}/>
            识别 PPT 图片文字（macOS 系统识别或本机 Tesseract，中文需相应支持）。旧版 .ppt 需 LibreOffice 转换。
          </label>
          <div className="row gap6 subtle">
            <span>{ocrChecking ? '正在检测 OCR 环境…' : ocrSupport ? (ocrSupport.supported ? 'OCR 环境可用' : '未检测到可用的 OCR') : 'OCR 环境检测失败'}</span>
            <button type="button" className="btn ghost xs" disabled={ocrChecking} onClick={() => void checkOcr()}>重新检测</button>
            {ocrSupport && !ocrSupport.supported && ocrSupport.platform === 'darwin' && <button type="button" className="btn ghost xs" disabled={ocrInstalling} onClick={() => void installOcr()}>{ocrInstalling ? '安装中…' : '安装 OCR（Homebrew）'}</button>}
            </div>
            {ocrSupport?.warnings.map(warning => <span className="subtle" key={warning}>{warning}</span>)}
            {ocrSupport && !ocrSupport.supported && <span className="subtle">手动安装指南：https://tesseract-ocr.github.io/tessdoc/Installation.html，安装后重新检测。</span>}
          {preview && (
            <div className="card card-pad stack gap6">
              <strong>扫描预览 · 共发现 {preview.totalFiles} 份可解析文件（预估耗时 {preview.estimatedSeconds}s）</strong>
              {skipArchived && (preview.skippedArchiveDirs?.length
                ? <details className="source-exclusions">
                    <summary>已跳过 {preview.skippedArchiveCount ?? preview.skippedArchiveDirs.length} 个归档目录
                      {(preview.skippedArchiveCount || 0) > 12 && '（展示前 12 个）'}</summary>
                    {preview.skippedArchiveDirs.slice(0, 12).map(path => <div className="mono" key={path}>{path}</div>)}
                  </details>
                : <span className="subtle">已跳过 {preview.skippedArchiveCount || 0} 个归档目录</span>)}
              <div className="row wrap gap6">
                <span className="pill">Word {preview.stats.docx}</span>
                <span className="pill">Excel {preview.stats.xlsx}</span>
                <span className="pill">PDF {preview.stats.pdf}</span>
                <span className="pill">PPT {preview.stats.pptx || 0}</span>
                <span className="pill">MD {preview.stats.md}</span>
                <span className="pill">TXT {preview.stats.txt}</span>
                <span className="pill cyan">源码 {preview.stats.code}</span>
              </div>
            </div>
          )}
        </fieldset>
        <div className="m-foot">
          {pending && <span className="subtle ellipsis" style={{ marginRight: 'auto' }} role="status">
            {previewing ? '正在预览目录' : '正在挂载目录'}　{active?.file}
          </span>}
          <button className="btn" onClick={closeModal}>{pending ? '后台继续' : '关闭'}</button>
          <CancelJobButton job={active} />
          {!pending && <button className="btn" disabled={!rootPath.trim()}
            onClick={() => runPreview(rootPath.trim())}>{preview ? '重新预览' : '预览目录'}</button>}
          {!pending && <button className="btn solid" onClick={startScan}>
            {tier === 'mixed' ? '挂载并开始整理 →' : '挂载目录并进入整理与提炼 →'}
          </button>}
        </div>
      </div>
    </div>
  )
}

const PromoteModal: React.FC = () => {
  const { modal, closeModal, invoke, bootstrap, toast } = useAppStore()
  const [preview, setPreview] = useState<PromotePreview | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')

  useEffect(() => {
    if (modal.type !== 'promote') return
    invoke<PromotePreview>(IPC_CHANNELS.KB_PREVIEW_PROMOTE, { cardId: modal.cardId }).then((res) => {
      if (res) {
        setPreview(res)
        setTitle(res.previewTitle)
        setContent(res.previewContent)
      }
    })
  }, [modal])

  if (modal.type !== 'promote' || !preview) return null

  const confirm = async () => {
    const result = await invoke<{ status: string }>(IPC_CHANNELS.KB_CONFIRM_PROMOTE, {
      sourceCardId: preview.sourceCard.id,
      title,
      content
    })
    if (!result) return
    await bootstrap()
    closeModal()
    toast(result.status === 'pending_review' ? '与个人知识有冲突，请前往知识冲突裁决' : '已通过脱敏复核，成功沉淀至「个人通用层」跨项目复用')
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>脱敏晋升至个人通用层 · 人工确认</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice blue">
            系统已自动扫描并标注客户名、人名、联系方式与金额等敏感实体（共命中 {preview.entities.length}{' '}
            处），请复核修改后确认入库；来源卡片保持不变。
          </div>
          {preview.entities.length > 0 && (
            <div className="row wrap gap8">
              {preview.entities.map((e, i) => (
                <span key={i} className="pill">
                  <span className="hl-old">{e.original}</span> → <span className="hl-new">{e.suggested}</span>
                </span>
              ))}
            </div>
          )}
          <div className="grid2">
            <div className="card card-pad stack gap6" style={{ background: 'var(--surface-2)' }}>
              <span className="subtle">{preview.sourceCard.tier === 'product' ? '产品标准层原卡片' : '项目客户层原卡片'}</span>
              <strong>{preview.sourceCard.title}</strong>
              <p style={{ lineHeight: 1.65 }}>{preview.sourceCard.content}</p>
            </div>
            <div className="card card-pad stack gap8">
              <span className="pill purple" style={{ alignSelf: 'flex-start' }}>
                <Shield size={11} /> 脱敏后个人通用层预览（可手工微调）
              </span>
              <label className="field">
                <span>脱敏标题</span>
                <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="field">
                <span>脱敏正文</span>
                <textarea rows={5} value={content} onChange={(e) => setContent(e.target.value)} />
              </label>
            </div>
          </div>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" disabled={!title.trim() || !content.trim()} onClick={confirm}>
            <Check size={14} /> 确认无敏感信息并入个人通用层
          </button>
        </div>
      </div>
    </div>
  )
}

const ExportDeliverableModal: React.FC = () => {
  const { modal, deliverables, closeModal, invoke, toast } = useAppStore()
  if (modal.type !== 'export') return null
  const d = deliverables.find((x) => x.id === modal.deliverableId)
  if (!d) return null

  const defaultFmt: ExportFormat =
    d.mode === 'ppt' ? 'pptx' : d.mode === 'table' ? 'xlsx' : d.mode === 'proto' ? 'html' : 'docx'
  const [format, setFormat] = useState<ExportFormat>(defaultFmt)
  const [includeRefs, setIncludeRefs] = useState(true)
  const [includeMeta, setIncludeMeta] = useState(true)
  const [exporting, setExporting] = useState(false)

  const doExport = async () => {
    setExporting(true)
    const res = await invoke<{ filePath?: string; suggestedFileName: string }>(
      IPC_CHANNELS.EXPORT_DELIVERABLE,
      { id: d.id, format, includeRefs, includeMeta }
    )
    setExporting(false)
    if (res?.filePath) {
      closeModal()
      toast(`已导出 ${format.toUpperCase()}：${res.suggestedFileName}`)
      await invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: res.filePath })
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>全本地多格式导出 · {d.title}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="notice">
            零外置依赖全本地导出：支持 <strong>.docx / .xlsx（含真公式）/ .pdf（Chromium 高清中文）/ .pptx（原生可编辑）/ .html / .md / .txt</strong>。
          </div>
          <label className="field">
            <span>导出格式</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
              {d.mode === 'ppt' && <option value="pptx">原生可编辑 PPTX (.pptx · ppt-master DrawingML)</option>}
              {d.mode === 'ppt' && <option value="svg">当前页 16:9 矢量 SVG (.svg)</option>}
              <option value="docx">Word 文档 (.docx)</option>
              <option value="xlsx">Excel 表格 (.xlsx · 工作量含真实公式)</option>
              <option value="pdf">高清中文 PDF (.pdf)</option>
              {d.mode === 'proto' && <option value="html">独立可交互 HTML 原型 (.html)</option>}
              <option value="md">Markdown (.md)</option>
              <option value="txt">纯文本 (.txt)</option>
            </select>
          </label>
          <div className="row wrap gap14" style={{ fontSize: 12.5 }}>
            <label className="row gap4">
              <input type="checkbox" checked={includeRefs} onChange={(e) => setIncludeRefs(e.target.checked)} />
              文末附锁定引用来源清单
            </label>
            <label className="row gap4">
              <input type="checkbox" checked={includeMeta} onChange={(e) => setIncludeMeta(e.target.checked)} />
              {d.mode === 'ppt' ? '写入每页演讲者备注（Speaker Notes）' : '包含版本与生成引擎声明头'}
            </label>
          </div>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" disabled={exporting} onClick={doExport}>
            <Download size={14} /> {exporting ? '正在编译导出…' : '立即导出并打开目录'}
          </button>
        </div>
      </div>
    </div>
  )
}

const PlanTaskModal: React.FC = () => {
  const { modal, planTasks, projects, closeModal, invoke, bootstrap, toast } = useAppStore()
  if (modal.type !== 'planTask') return null
  const existing = modal.taskId ? planTasks.find((t) => t.id === modal.taskId) : undefined

  const [projectId, setProjectId] = useState(existing?.projectId || projects[0]?.id || '')
  const [name, setName] = useState(existing?.name || '')
  const [priority, setPriority] = useState<PlanPriority>(existing?.priority || 'P1 高')
  const [status, setStatus] = useState<PlanStatus>(existing?.status || '未开始')
  const [role, setRole] = useState(existing?.role || '产品/交付顾问')
  const [startDate, setStartDate] = useState(existing?.startDate || '2027-01-02')
  const [endDate, setEndDate] = useState(existing?.endDate || '2027-01-10')
  const [pct, setPct] = useState(existing?.pct ?? 0)
  const [isMilestone, setIsMilestone] = useState(existing?.isMilestone ?? false)
  const [note, setNote] = useState(existing?.note || '')

  const save = async () => {
    if (!name.trim()) return toast('请填写任务名称')
    await invoke(IPC_CHANNELS.PLAN_UPSERT_TASK, {
      id: existing?.id,
      projectId,
      name: name.trim(),
      priority,
      status,
      role,
      startDate,
      endDate,
      pct,
      isMilestone,
      note
    })
    await bootstrap()
    closeModal()
    toast(existing ? '计划任务已更新' : '已新增计划任务')
  }

  const remove = async () => {
    if (!existing) return
    await invoke(IPC_CHANNELS.PLAN_DELETE_TASK, { id: existing.id })
    await bootstrap()
    closeModal()
    toast('已删除计划任务')
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>{existing ? `编辑计划任务 · ${existing.name}` : '新建项目计划任务'}</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <div className="grid2">
            <label className="field">
              <span>归属项目 *</span>
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>任务 / 里程碑名称 *</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          </div>
          <div className="grid3">
            <label className="field">
              <span>优先级</span>
              <select value={priority} onChange={(e) => setPriority(e.target.value as PlanPriority)}>
                {(['P0 紧急', 'P1 高', 'P2 中', 'P3 低'] as const).map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>状态</span>
              <select value={status} onChange={(e) => setStatus(e.target.value as PlanStatus)}>
                {(['未开始', '进行中', '有风险', '已阻塞', '已完成'] as const).map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>负责人 / 角色</span>
              <input type="text" value={role} onChange={(e) => setRole(e.target.value)} />
            </label>
          </div>
          <div className="grid3">
            <label className="field">
              <span>开始日期</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label className="field">
              <span>结束日期</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <label className="field">
              <span>完成进度 (%)</span>
              <input type="number" min={0} max={100} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
            </label>
          </div>
          <label className="row gap6" style={{ fontSize: 12.5 }}>
            <input type="checkbox" checked={isMilestone} onChange={(e) => setIsMilestone(e.target.checked)} />
            标记为关键里程碑（甘特图显示 ◆ 菱形标记）
          </label>
          <label className="field">
            <span>备注 / 风险说明</span>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        <div className="m-foot">
          {existing && (
            <button className="btn danger" style={{ marginRight: 'auto' }} onClick={remove}>
              删除任务
            </button>
          )}
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" onClick={save}>
            {existing ? '保存修改' : '创建任务'}
          </button>
        </div>
      </div>
    </div>
  )
}

const PlanExportModal: React.FC = () => {
  const { closeModal, invoke, toast } = useAppStore()
  const [format, setFormat] = useState<ExportFormat>('xlsx')

  const doExport = async () => {
    const res = await invoke<{ filePath?: string; suggestedFileName: string }>(
      IPC_CHANNELS.EXPORT_PLAN_TASKS,
      { format, landscape: true }
    )
    if (res?.filePath) {
      closeModal()
      toast(`已导出项目计划：${res.suggestedFileName}`)
      await invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: res.filePath })
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>导出项目计划排期</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <label className="field">
            <span>选择导出格式</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
              <option value="xlsx">Excel 计划表 (.xlsx)</option>
              <option value="docx">Word 计划说明 (.docx)</option>
              <option value="pdf">PDF 排期表 (.pdf)</option>
              <option value="md">Markdown (.md)</option>
              <option value="txt">纯文本 (.txt)</option>
            </select>
          </label>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" onClick={doExport}>
            <Download size={14} /> 导出并打开目录
          </button>
        </div>
      </div>
    </div>
  )
}

const NewTodoModal: React.FC = () => {
  const { projects, closeModal, invoke, bootstrap, toast } = useAppStore()
  const [title, setTitle] = useState('')
  const [projectId, setProjectId] = useState(projects[0]?.id || '')
  const [dueDate, setDueDate] = useState('2027-01-03')

  const save = async () => {
    if (!title.trim()) return toast('请填写待办标题')
    await invoke(IPC_CHANNELS.TODO_CREATE, {
      projectId: projectId || null,
      title: title.trim(),
      dueDate,
      sourceType: 'manual'
    })
    await bootstrap()
    closeModal()
    toast('已新增待办事项')
  }

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>新建待办事项</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <label className="field">
            <span>事项名称 *</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="grid2">
            <label className="field">
              <span>归属项目</span>
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">通用</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>截止日期</span>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
          </div>
        </div>
        <div className="m-foot">
          <button className="btn" onClick={closeModal}>
            取消
          </button>
          <button className="btn solid" onClick={save}>
            创建待办
          </button>
        </div>
      </div>
    </div>
  )
}

const WeeklyReportModal: React.FC = () => {
  const { modal, closeModal, invoke, toast } = useAppStore()
  const [markdown, setMarkdown] = useState('')

  useEffect(() => {
    if (modal.type !== 'weeklyReport') return
    invoke<{ markdown: string }>(IPC_CHANNELS.PLAN_GENERATE_WEEKLY_REPORT, {
      projectId: modal.projectId
    }).then((res) => {
      if (res) setMarkdown(res.markdown)
    })
  }, [modal])

  if (modal.type !== 'weeklyReport') return null

  return (
    <div className="modal-backdrop" onClick={closeModal}>
      <div className="modal-box xl" onClick={(e) => e.stopPropagation()}>
        <div className="m-head">
          <h2>一键聚合项目周报</h2>
          <button className="btn ghost sm" onClick={closeModal}>
            <X size={16} />
          </button>
        </div>
        <div className="m-body stack">
          <textarea rows={16} value={markdown} onChange={(e) => setMarkdown(e.target.value)} />
        </div>
        <div className="m-foot">
          <button
            className="btn soft"
            onClick={() => {
              navigator.clipboard?.writeText(markdown)
              toast('周报 Markdown 已复制到剪贴板')
            }}
          >
            复制周报文本
          </button>
          <button className="btn solid" onClick={closeModal}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}

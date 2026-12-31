import React, { useState } from 'react'
import { Archive, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { cloudProtocols, isCloudProtocol } from '@shared/cloud-model'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { BootstrapPayload, ModelProvider, PptThemeId, TaskRouteType } from '@shared/types/domain'
import { useAppStore } from '../stores/appStore'

export const SettingsPage: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const { providers, taskRoutes, settings, setModal, invoke, bootstrap, applyBootstrap, toast } =
    useAppStore()
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; latencyMs: number; detail: string }>
  >({})

  if (!settings) return null

  const updateProviderField = async (
    p: ModelProvider,
    key: string,
    value: string
  ) => {
    await invoke(IPC_CHANNELS.MODEL_UPSERT_PROVIDER, {
      id: p.id,
      name: p.name,
      type: p.type,
      config: { ...p.config, [key]: value },
      isDefault: p.isDefault,
      maskEnabled: p.maskEnabled
    })
    await bootstrap()
  }

  const setDefaultProvider = async (id: string) => {
    await invoke(IPC_CHANNELS.MODEL_SET_DEFAULT, { id })
    await bootstrap()
    toast('已切换默认模型引擎')
  }

  const testProvider = async (id: string) => {
    setTestingId(id)
    const res = await invoke<{ ok: boolean; latencyMs: number; detail: string }>(
      IPC_CHANNELS.MODEL_TEST_CONNECTION,
      { id }
    )
    setTestingId(null)
    await bootstrap()
    if (res) {
      setTestResults((prev) => ({ ...prev, [id]: res }))
      toast(`${res.ok ? '✓ 连通正常' : '⚠ 未连通'} (${res.latencyMs}ms)：${res.detail}`)
    }
  }

  const updateRoute = async (taskType: TaskRouteType, providerId: string) => {
    await invoke(IPC_CHANNELS.MODEL_SET_TASK_ROUTE, { taskType, providerId })
    await bootstrap()
    toast('任务模型路由已更新')
  }

  const updateSettings = async (patch: Record<string, unknown>) => {
    await invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch)
    await bootstrap()
  }

  const clearBusiness = async () => {
    const data = await invoke<BootstrapPayload>(IPC_CHANNELS.APP_CLEAR_DEMO_DATA)
    if (data) {
      applyBootstrap(data)
      toast('已清空全部业务数据，保留 16 类基础模板与模型配置')
    }
  }

  const backupWorkspace = async () => {
    const res = await invoke<{ filePath: string }>(IPC_CHANNELS.APP_BACKUP_WORKSPACE)
    if (res?.filePath) {
      toast(`已生成工作空间备份包：${res.filePath}`)
      await invoke(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, { filePath: res.filePath })
    }
  }

  return (
    <div>
      {!embedded && (
        <div className="page-head">
          <div>
            <h1>模型引擎与桌面系统设置</h1>
            <p>
              可选择本地 Claude Code CLI、Codex CLI（只读沙箱）或云端 API。密钥由系统密钥链加密存储。
            </p>
          </div>
          <div className="row wrap gap8">
            <button className="btn" onClick={backupWorkspace}>
              <Archive size={14} /> 备份工作空间
            </button>
            <button className="btn" onClick={clearBusiness}>
              <Trash2 size={14} /> 清空业务数据
            </button>
            <button className="btn solid" onClick={() => setModal({ type: 'addProvider' })}>
              <Plus size={14} /> 新增模型
            </button>
          </div>
        </div>
      )}

      {embedded && (
        <div className="between wrap" style={{ marginBottom: 12 }}>
          <span className="subtle">
            本地 Claude Code CLI / Codex CLI（只读沙箱）/ 云端 API
          </span>
          <div className="row wrap gap8">
            <button className="btn sm" onClick={backupWorkspace}>
              <Archive size={13} /> 备份工作空间
            </button>
            <button className="btn sm" onClick={clearBusiness}>
              <Trash2 size={13} /> 清空业务数据
            </button>
            <button className="btn solid sm" onClick={() => setModal({ type: 'addProvider' })}>
              <Plus size={13} /> 新增模型
            </button>
          </div>
        </div>
      )}

      <div className="stack gap14">
        {/* 1. Model Providers */}
        <div className="card card-pad stack">
          <div className="between">
            <h3>1. 模型提供方配置（Provider）</h3>
            <span className="subtle">通过「新增模型」接入自己的 API，密钥在本机加密存储。</span>
          </div>
          <div className="grid2">
            {providers.map((p) => (
              <div
                key={p.id}
                className="card card-pad stack gap8"
                style={{
                  borderColor: p.isDefault ? 'var(--brand)' : 'var(--border)',
                  background: p.isDefault ? 'var(--brand-soft)' : 'var(--surface-solid)'
                }}
              >
                <div className="between">
                  <div className="row gap6">
                    <span
                      className={`status-dot ${
                        p.type === 'ccr' ? '' : p.type === 'codex' ? 'purple' : 'amber'
                      }`}
                    />
                    <strong>{p.name}</strong>
                  </div>
                  {p.isDefault ? (
                    <span className="pill blue">当前默认</span>
                  ) : (
                    <button className="btn soft xs" onClick={() => setDefaultProvider(p.id)}>
                      设为默认
                    </button>
                  )}
                </div>
                <p className="subtle" style={{ lineHeight: 1.5 }}>
                  {isCloudProtocol(p.type) ? cloudProtocols[p.type] : p.config.desc || ''}
                </p>

                {p.type === 'ccr' ? (
                  <label className="field">
                    <span>Claude Code 可执行路径（留空自动探测）</span>
                    <input
                      type="text"
                      defaultValue={p.config.binPath || ''}
                      placeholder={p.detectedBinPath || '填写 claude 可执行文件的绝对路径'}
                      disabled={!!testingId}
                      onBlur={(e) => {
                        const bin = e.target.value.trim()
                        if (bin !== (p.config.binPath || '')) {
                          setTestResults(prev => {
                            const next = { ...prev }
                            delete next[p.id]
                            return next
                          })
                          void updateProviderField(p, 'binPath', bin)
                        }
                      }}
                    />
                    <span className="subtle" style={{ overflowWrap: 'anywhere' }}>
                      {p.detectedBinPath ? `已找到 ${p.detectedBinPath}` : '未找到 Claude Code CLI，请检查路径或安装 Claude Code。'}
                    </span>
                  </label>
                ) : p.type === 'codex' ? (
                  <div className="grid2">
                    <label className="field">
                      <span>Codex 可执行路径（留空自动探测）</span>
                      <input
                        type="text"
                        defaultValue={p.config.binPath || ''}
                        placeholder="自动探测（PATH / ChatGPT.app / Codex.app）"
                        onBlur={(e) => updateProviderField(p, 'binPath', e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>非交互参数（强制 --sandbox read-only）</span>
                      <input
                        type="text"
                        defaultValue={p.config.args || ''}
                        onBlur={(e) => updateProviderField(p, 'args', e.target.value)}
                      />
                    </label>
                  </div>
                ) : isCloudProtocol(p.type) ? (
                  <div className="sub-panel stack gap8">
                    <div className="between wrap gap6">
                      <strong style={{ overflowWrap: 'anywhere' }}>{p.config.model || '待填写模型 ID'}</strong>
                      <button className="btn soft xs" disabled={!!testingId} onClick={() => {
                        setTestResults(prev => {
                          const next = { ...prev }
                          delete next[p.id]
                          return next
                        })
                        setModal({ type: 'addProvider', providerId: p.id })
                      }}>编辑模型与密钥</button>
                    </div>
                    <span className="subtle" style={{ overflowWrap: 'anywhere' }}>{p.config.endpoint || '待填写 API Base URL'}</span>
                    {!p.hasApiKey && <span className="subtle">尚未配置 API Key</span>}
                  </div>
                ) : (
                  <div className="grid2">
                    <label className="field">
                      <span>API Base URL</span>
                      <input
                        type="text"
                        defaultValue={p.config.endpoint || ''}
                        onBlur={(e) => updateProviderField(p, 'endpoint', e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>模型 ID</span>
                      <input
                        type="text"
                        defaultValue={p.config.model || ''}
                        onBlur={(e) => updateProviderField(p, 'model', e.target.value)}
                      />
                    </label>
                  </div>
                )}

                {(p.type !== 'ollama') && <span className="subtle">
                  测试将发送一条固定测试指令并反馈实际执行通道（不附带知识卡片，可能消耗少量模型额度）。
                </span>}
                <div className="between">
                  <span className="subtle">
                    {p.type === 'ccr' ? '本机 CLI 直连' : p.maskEnabled && settings.desensitize.enabledForCloud
                      ? '已启用云端流式脱敏还原'
                      : p.type === 'codex' || p.type === 'ollama'
                        ? '本机进程 / 回环直连'
                        : '直连'}
                    {p.type !== 'ccr' && p.hasApiKey ? ' · 密钥已加密保存' : ''}
                  </span>
                  <button
                    className="btn sm"
                    disabled={!!testingId}
                    onClick={() => testProvider(p.id)}
                  >
                    <RefreshCw size={12} /> {testingId === p.id ? '检测中…' : (p.type !== 'ollama') ? '测试实际调用' : '测试连通性'}
                  </button>
                </div>
                {testResults[p.id] && (
                  <div className={`notice ${testResults[p.id].ok ? 'green' : 'amber'}`} style={{ fontSize: 12 }}>
                    <strong>{testResults[p.id].ok ? '✓ 连通正常' : '⚠ 检测未通过'}</strong>（
                    {testResults[p.id].latencyMs}ms）：{testResults[p.id].detail}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* 2. Task Routes & 3. Cloud Desensitizer */}
        <div className="grid2">
          <div className="card card-pad stack">
            <h3>2. 按任务类型路由模型</h3>
            <span className="subtle">可为每类任务单独选择模型。</span>
            {(
              [
                ['extract', '目录批量文档提炼与卡片切分'],
                ['draft', '长文档与交付物分章起草'],
                ['code', '代码仓库解读与详细设计对齐'],
                ['qa', '全局 AI 助手答疑与排查'],
                ['template', '导入样例解析与模板归纳']
              ] as Array<[TaskRouteType, string]>
            ).map(([k, label]) => {
              const current = taskRoutes.find((r) => r.taskType === k)?.providerId || providers[0]?.id || ''
              return (
                <div key={k} className="between gap10">
                  <span style={{ fontSize: 13 }}>{label}</span>
                  <select
                    value={current}
                    onChange={(e) => updateRoute(k, e.target.value)}
                    style={{ maxWidth: 240 }}
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </div>

          <div className="card card-pad stack">
            <div className="between">
              <h3>3. 云端发送前流式脱敏网关</h3>
              <label className="row gap6" style={{ fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={settings.desensitize.enabledForCloud}
                  onChange={(e) =>
                    updateSettings({
                      desensitize: { ...settings.desensitize, enabledForCloud: e.target.checked }
                    })
                  }
                />
                开启自动脱敏还原
              </label>
            </div>
            <span className="subtle">
              路由到云端模型时自动将敏感实体替换为可逆占位符，流式返回时按滑动窗口实时还原：
            </span>
            <label className="field">
              <span>自定义脱敏映射词典（每行：原词 =&gt; 替换词）</span>
              <textarea
                rows={4}
                defaultValue={settings.desensitize.customDict}
                onBlur={(e) =>
                  updateSettings({
                    desensitize: { ...settings.desensitize, customDict: e.target.value }
                  })
                }
              />
            </label>
          </div>
        </div>

        {/* 4. Local Data Dir & Formats */}
        <div className="card card-pad stack">
          <h3>4. 通用文档格式与本机数据目录</h3>
          <div className="grid3">
            <label className="field">
              <span>本机数据目录（SQLite + 模板母版 + 导出）</span>
              <input type="text" value={settings.dataDir} readOnly />
            </label>
            <label className="field">
              <span>PDF 导出默认中文字体</span>
              <input
                type="text"
                defaultValue={settings.pdfFont}
                onBlur={(e) => updateSettings({ pdfFont: e.target.value })}
              />
            </label>
            <label className="field">
              <span>桌面端跨平台架构</span>
              <input type="text" value="macOS (arm64/x64) & Windows (x64) · Local-First" readOnly />
            </label>
          </div>
          <div className="row wrap gap8" style={{ fontSize: 12.5 }}>
            <span className="muted">全本地零外置依赖支持：</span>
            <span className="pill blue">Word (.docx)</span>
            <span className="pill green">Excel (.xlsx 含公式)</span>
            <span className="pill red">PDF (.pdf Chromium矢量)</span>
            <span className="pill">Markdown (.md)</span>
            <span className="pill">纯文本 (.txt)</span>
            <span className="pill cyan">PPTX（ppt-master 原生可编辑）</span>
            <span className="pill purple">交互原型 (.html)</span>
          </div>
        </div>

        {/* 5. Embedded ppt-master Skill */}
        <div className="card card-pad stack">
          <div className="between wrap">
            <div className="row gap8">
              <h3>5. 内置 Skill 扩展引擎</h3>
              <span className="pill purple">已嵌入 ppt-master Skill</span>
              <span className="pill green">运行就绪</span>
            </div>
            <span className="subtle">管线：{settings.pptSkill.pipeline}</span>
          </div>
          <div className="grid3">
            <label className="field">
              <span>默认画布比例</span>
              <select
                value={settings.pptSkill.ratio}
                onChange={(e) =>
                  updateSettings({
                    pptSkill: { ...settings.pptSkill, ratio: e.target.value as '16:9' | '4:3' }
                  })
                }
              >
                <option value="16:9">16:9 宽屏（默认）</option>
                <option value="4:3">4:3 标准屏</option>
              </select>
            </label>
            <label className="field">
              <span>默认视觉主题</span>
              <select
                value={settings.pptSkill.theme}
                onChange={(e) =>
                  updateSettings({
                    pptSkill: { ...settings.pptSkill, theme: e.target.value as PptThemeId }
                  })
                }
              >
                <option value="navy">商务深蓝 (Navy)</option>
                <option value="indigo">科技靛蓝 (Indigo)</option>
                <option value="minimal">极简咨询白 (Minimal)</option>
              </select>
            </label>
            <label className="field">
              <span>企业参考 PPT 母版</span>
              <input
                type="text"
                defaultValue={settings.pptSkill.masterPptx}
                onBlur={(e) =>
                  updateSettings({
                    pptSkill: { ...settings.pptSkill, masterPptx: e.target.value }
                  })
                }
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  )
}

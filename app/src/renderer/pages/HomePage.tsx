import React, { useMemo, useState } from 'react'
import { FolderSearch, Plus, Sparkles } from 'lucide-react'
import { PLAYBOOKS, STATUS_LABELS, TODO_SOURCE_LABELS } from '@shared/constants/playbooks'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type { DeliverableMode, TemplateGroup } from '@shared/types/domain'
import heroMountain from '../assets/hero_mountain.png'
import { useAppStore } from '../stores/appStore'

const modeLabel = (m: DeliverableMode) =>
  m === 'table' ? '表格' : m === 'proto' ? '原型' : m === 'gantt' ? '甘特' : m === 'ppt' ? 'PPT演示' : '文档'
const modePill = (m: DeliverableMode) =>
  m === 'table' ? 'green' : m === 'proto' ? 'purple' : m === 'gantt' ? 'amber' : m === 'ppt' ? 'cyan' : 'blue'

export const HomePage: React.FC = () => {
  const {
    platform,
    projects,
    templates,
    deliverables,
    cards,
    queue,
    conflicts,
    todos,
    providers,
    activePlaybook,
    setPlaybook,
    setPage,
    setKbTab,
    openProject,
    openStudio,
    setModal,
    invoke,
    bootstrap,
    toast
  } = useAppStore()

  const [composerText, setComposerText] = useState('')
  const [composerProjId, setComposerProjId] = useState('')
  const [composerTplId, setComposerTplId] = useState('')

  const activeProvider = providers.find((p) => p.isDefault) || providers[0]
  const openTodos = todos.filter((t) => !t.done)

  const intent = useMemo(() => {
    const t = composerText.trim()
    const autoProj =
      projects.find((p) => t.includes(p.name.split(' · ')[0]) || t.includes(p.name)) || projects[0]
    let autoCode = 'spec'
    if (/蓝图|PPT|演示|汇报/i.test(t)) autoCode = 'blueprint'
    else if (/培训|课件/.test(t)) autoCode = 'train'
    else if (/详细设计|接口|表结构/.test(t)) autoCode = 'design'
    else if (/定制|差异/.test(t)) autoCode = 'gap'
    else if (/拆解|招标/.test(t)) autoCode = 'split'
    else if (/工作量|人日|报价|评估/.test(t)) autoCode = 'estimate'
    else if (/原型|线框|界面/.test(t)) autoCode = 'proto'
    else if (/测试用例/.test(t)) autoCode = 'test'
    else if (/纪要|会议/.test(t)) autoCode = 'meeting'
    else if (/PRD|产品需求/i.test(t)) autoCode = 'prd'

    const proj = projects.find((p) => p.id === composerProjId) || autoProj
    const tpl =
      templates.find((x) => x.id === composerTplId || x.code === composerTplId) ||
      templates.find((x) => x.code === autoCode) ||
      templates[0]
    const upstreams = proj ? deliverables.filter((d) => d.projectId === proj.id) : []
    const kCount = proj
      ? cards.filter(
          (c) =>
            c.tier === 'personal' ||
            (!c.projectReference && c.tier === 'product' && (!proj.productId || c.productId === proj.productId)) ||
            (c.tier === 'project' && c.projectId === proj.id)
        ).length
      : cards.filter((c) => c.tier === 'personal').length

    return { hasInput: Boolean(t), proj, tpl, upstreams, kCount }
  }, [composerText, composerProjId, composerTplId, projects, templates, deliverables, cards])

  const pb = PLAYBOOKS[activePlaybook] || PLAYBOOKS['交付实施']

  const launchComposer = () => {
    setModal({
      type: 'wizard',
      templateId: intent.tpl?.id || intent.tpl?.code || 'spec',
      projectId: intent.proj?.id,
      req: composerText.trim() || undefined
    })
  }

  const toggleTodo = async (id: string) => {
    await invoke(IPC_CHANNELS.TODO_TOGGLE, { id })
    await bootstrap()
  }

  return (
    <div>
      <div
        className="hero-box"
        style={{
          backgroundImage: `linear-gradient(90deg, rgba(244,248,255,0.92) 0%, rgba(244,248,255,0.78) 52%, rgba(244,248,255,0.22) 100%), url(${heroMountain})`
        }}
      >
        <div className="between wrap">
          <div>
            <h1 style={{ fontSize: 19, fontWeight: 700 }}>早上好，今天推进哪一项交付？</h1>
            <div className="row wrap gap10" style={{ marginTop: 4, fontSize: 12.5, color: 'var(--text-2)' }}>
              <span>{openTodos.length} 项待办跟进</span>·
              <a
                href="#queue"
                onClick={(e) => {
                  e.preventDefault()
                  setKbTab('queue')
                  setPage('kb')
                }}
              >
                {queue.length} 张自动提炼卡片待复核
              </a>
              ·
              <a
                href="#conflicts"
                style={{ color: 'var(--amber)' }}
                onClick={(e) => {
                  e.preventDefault()
                  setKbTab('conflicts')
                  setPage('kb')
                }}
              >
                {conflicts.length} 条知识冲突待处理
              </a>
            </div>
          </div>
          <div className="row gap6">
            <button className="btn soft sm" onClick={() => setModal({ type: 'folderScan' })}>
              <FolderSearch size={14} /> 扫描目录
            </button>
            <button className="btn sm" onClick={() => setModal({ type: 'wizard', templateId: 'spec' })}>
              <Plus size={14} /> 新建交付物
            </button>
          </div>
        </div>

        {/* Layer 1: User Input Card & Explicit Action Footer */}
        <div className="composer-card">
          <div className="composer-head">
            <span>
              <strong>工作需求输入</strong>（描述目标、受众或背景，输入完毕点击右下角开始可控创作）
            </span>
            {composerText ? (
              <button
                className="btn ghost xs"
                onClick={() => {
                  setComposerText('')
                  setComposerProjId('')
                  setComposerTplId('')
                }}
              >
                清空
              </button>
            ) : (
              <span>快捷键：{platform === 'darwin' ? '⌘' : 'Ctrl'}+Enter 启动</span>
            )}
          </div>
          <textarea
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                launchComposer()
              }
            }}
            placeholder="描述你要产出的交付物目标、受众或背景（例如：基于已导入的需求文档编写详细设计或生成 16:9 汇报 PPT）…"
          />
          <div className="composer-footer">
            <select
              value={composerProjId}
              onChange={(e) => setComposerProjId(e.target.value)}
              title="归属项目"
            >
              <option value="">
                项目：自动识别 ({intent.proj?.name.split(' · ')[0] || '无'})
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={composerTplId}
              onChange={(e) => setComposerTplId(e.target.value)}
              title="交付物类型"
            >
              <option value="">交付物：自动识别 ({intent.tpl?.name || '交付需求文档'})</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}（{modeLabel(t.mode)}）
                </option>
              ))}
            </select>
            <span className="subtle">引擎：{activeProvider?.name || '本地 Claude Code CLI'}</span>
            <button className="btn solid right" onClick={launchComposer}>
              <Sparkles size={14} /> 开始可控创作 →
            </button>
          </div>
        </div>

        {/* Layer 2: Read-Only AI Context Preview Strip */}
        <div
          className={`intent-preview ${
            intent.hasInput || composerProjId || composerTplId ? '' : 'idle'
          }`}
        >
          {!intent.hasInput && !composerProjId && !composerTplId ? (
            <>
              <Sparkles size={13} />
              <span>
                输入需求后，AI 将在此实时预判归属项目、上游交付物及三层可引用知识（只读预览，也可在上方底栏手动指定）。
              </span>
            </>
          ) : (
            <>
              <span className="pill blue">
                <Sparkles size={11} /> AI 实时预判
              </span>
              <span>
                已自动匹配：<b>{intent.proj?.name || '通用'}</b> → <b>{intent.tpl?.name}</b>（
                {intent.tpl ? modeLabel(intent.tpl.mode) : '文档'}）
              </span>
              <span>
                · 将装配上游 <b>{intent.upstreams.length}</b> 份 · 三层知识 <b>{intent.kCount}</b> 条
                {intent.tpl?.mode === 'ppt' && (
                  <>
                    {' '}
                    · <strong style={{ color: 'var(--purple)' }}>自动调用 ppt-master Skill</strong>
                  </>
                )}
              </span>
            </>
          )}
        </div>

        {/* Layer 3: Generic Role Prompt Templates */}
        <div className="example-shelf">
          <span className="subtle" style={{ fontWeight: 600 }}>
            常用快捷起草（点击填入上方输入框）：
          </span>
          {[
            ['✦ 编写详细设计文档', '基于已确认的交付需求文档，结合关联代码仓库编写详细设计文档'],
            ['✦ 生成项目蓝图 PPT', '基于调研记录与需求文档，调用 ppt-master 生成 16:9 项目蓝图汇报 PPT'],
            ['✦ 售前工作量评估', '基于需求拆解与定制化差异分析，输出包含风险系数的可计算工作量评估表'],
            ['✦ 制作培训课件 PPT', '面向业务关键用户制作系统操作培训课件 PPT 与上机实操演练'],
            ['✦ 整理会议纪要', '整理本次评审会议记录，提炼已达成结论、待确认事项与行动项']
          ].map(([label, prompt]) => (
            <button
              key={label}
              className="example-chip"
              onClick={() => {
                setComposerText(prompt)
                setComposerProjId('')
                setComposerTplId('')
                toast('已填入起草指令到上方输入框')
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Playbook Strip */}
      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="between wrap" style={{ marginBottom: 12 }}>
          <div className="row gap10 wrap">
            <h2 style={{ fontSize: 15 }}>工作流剧本</h2>
            <div className="tabs">
              {(Object.keys(PLAYBOOKS) as TemplateGroup[]).map((k) => (
                <button key={k} className={activePlaybook === k ? 'on' : ''} onClick={() => setPlaybook(k)}>
                  {k}
                </button>
              ))}
            </div>
          </div>
          <span className="subtle">点击任意节点，自动带入上游交付物与三层知识启动创作</span>
        </div>
        <div className="chain">
          {pb.map((node, i) => (
            <React.Fragment key={`${activePlaybook}_${node.id}_${i}`}>
              {i > 0 && <span className="chain-arrow">→</span>}
              <button
                className={`chain-node ${i < 2 ? 'done' : i === 2 ? 'ready' : ''}`}
                onClick={() => setModal({ type: 'wizard', templateId: node.id })}
              >
                <div className="between">
                  <span className="subtle">0{i + 1}</span>
                  <span className={`pill ${modePill(node.mode)}`} style={{ fontSize: 10.5, padding: '1px 6px' }}>
                    {modeLabel(node.mode)}
                  </span>
                </div>
                <strong style={{ fontSize: 13 }}>{node.name}</strong>
                <span className="subtle">点击按流程生成</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Active Projects Grid */}
      {projects.length > 0 ? (
        <div className="grid3" style={{ marginBottom: 16 }}>
          {projects.map((p) => {
            const dCount = deliverables.filter((d) => d.projectId === p.id).length
            const nextStage = p.stages[p.stageIdx] || '收尾'
            const pct = p.stages.length > 0 ? Math.round(((p.stageIdx + 1) / p.stages.length) * 100) : 0
            return (
              <div key={p.id} className="card card-pad stack gap10">
                <div className="between">
                  <div className="row gap6" style={{ minWidth: 0 }}>
                    <span className="proj-dot" style={{ background: p.color }} />
                    <strong className="ellipsis">{p.name}</strong>
                  </div>
                  <span className="pill">{p.line}</span>
                </div>
                <div className="subtle">{p.profile.status}</div>
                <div>
                  <div className="between subtle" style={{ marginBottom: 4 }}>
                    <span>当前阶段：{nextStage}</span>
                    <span>
                      {p.stageIdx + 1}/{p.stages.length}
                    </span>
                  </div>
                  <div className="progress">
                    <i style={{ width: `${pct}%`, background: p.color }} />
                  </div>
                </div>
                <div className="between" style={{ paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                  <span className="subtle">{dCount} 份交付物</span>
                  <button className="btn soft xs" onClick={() => openProject(p.id)}>
                    进入工作现场 →
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="card card-pad between wrap" style={{ marginBottom: 16 }}>
          <div className="col gap4">
            <strong>欢迎使用知序个人工作台</strong>
            <span className="subtle">
              当前工作区干净无预置业务数据。先创建第一个项目并挂载本地文档/代码目录，即可开始沉淀知识与可控创作。
            </span>
          </div>
          <div className="row gap8">
            <button className="btn soft sm" onClick={() => setModal({ type: 'folderScan' })}>
              <FolderSearch size={14} /> 挂载本地目录
            </button>
            <button className="btn solid sm" onClick={() => setModal({ type: 'newProject' })}>
              <Plus size={14} /> 新建第一个项目
            </button>
          </div>
        </div>
      )}

      {/* Bottom 2-column: Recent Deliverables + Knowledge/Todos */}
      <div className="grid2">
        <div className="card">
          <div className="card-head">
            <h3>最近交付物</h3>
            <button className="btn ghost xs" onClick={() => setPage('deliverables')}>
              全部 →
            </button>
          </div>
          <div>
            {deliverables.length > 0 ? (
              deliverables.slice(0, 5).map((d) => (
                <div key={d.id} className="lrow">
                  <span className={`pill ${modePill(d.mode)}`}>{modeLabel(d.mode)}</span>
                  <div className="col flex1" style={{ cursor: 'pointer' }} onClick={() => openStudio(d.id)}>
                    <strong className="ellipsis">{d.title}</strong>
                    <span className="subtle ellipsis">
                      {projects.find((p) => p.id === d.projectId)?.name || '通用'} · V{d.currentVersionNum} ·{' '}
                      {STATUS_LABELS[d.status]} · {d.modelUsed}
                    </span>
                  </div>
                  <span className="subtle">{d.updatedAt.slice(5, 16).replace('T', ' ')}</span>
                </div>
              ))
            ) : (
              <div className="card-pad subtle">暂无交付物，可点击上方工作流剧本节点或「新建交付物」开始。</div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h3>知识自动沉淀动态 & 待办</h3>
            <button className="btn ghost xs" onClick={() => setPage('plan')}>
              计划与待办 →
            </button>
          </div>
          <div>
            <div className="lrow" style={{ background: '#f8faff' }}>
              <span className="pill amber">自动提炼</span>
              <div className="col flex1">
                <strong className="ellipsis">
                  目录扫描新增 {queue.length} 张知识卡片、{conflicts.length} 条版本冲突
                </strong>
                <span className="subtle">支持一键批量复核与三模式冲突裁决</span>
              </div>
              <button
                className="btn soft xs"
                onClick={() => {
                  setKbTab('queue')
                  setPage('kb')
                }}
              >
                去复核
              </button>
            </div>
            {openTodos.slice(0, 4).map((t) => (
              <div key={t.id} className="lrow">
                <input type="checkbox" checked={t.done} onChange={() => toggleTodo(t.id)} />
                <div className="col flex1">
                  <span className="ellipsis">{t.title}</span>
                  <span className="subtle">
                    {projects.find((p) => p.id === t.projectId)?.name || '通用'} · 来源：
                    {TODO_SOURCE_LABELS[t.sourceType]}
                  </span>
                </div>
                {t.dueDate && (
                  <span className={`pill ${t.dueDate <= '2026-12-30' ? 'red' : 'amber'}`}>
                    {t.dueDate.slice(5)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

import React, { useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  FolderPlus,
  FolderSearch,
  Layers,
  MessageSquare,
  Sparkles,
  X
} from 'lucide-react'
import { useAppStore } from '../stores/appStore'

export const ONBOARDING_STORAGE_KEY = 'zhixu_onboarding_done'

interface GuideStep {
  id: string
  index: number
  title: string
  shortTitle: string
  subtitle: string
  done: boolean
  doneLabel: string
  icon: React.ReactNode
  highlights: string[]
  tip: string
  primaryLabel: string
  onPrimary: () => void
  secondaryLabel?: string
  onSecondary?: () => void
}

export const OnboardingModal: React.FC = () => {
  const {
    platform,
    projects,
    sources,
    cards,
    deliverables,
    providers,
    closeModal,
    setModal,
    setPage,
    setKbTab,
    toggleDrawer,
    toast
  } = useAppStore()

  const [stepIdx, setStepIdx] = useState(0)
  const [dontShowAgain, setDontShowAgain] = useState(true)

  const activeProvider = providers.find((p) => p.isDefault) || providers[0]
  const hasProject = projects.length > 0
  const hasSource = sources.length > 0
  const hasCards = cards.length > 0
  const hasDeliv = deliverables.length > 0

  const markDismissed = (forceSave?: boolean) => {
    if (forceSave ?? dontShowAgain) {
      try {
        window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
      } catch {
        // ignore storage error
      }
    }
  }

  const finishAndClose = () => {
    markDismissed(true)
    closeModal()
  }

  const jumpWithDismiss = (fn: () => void) => {
    markDismissed(dontShowAgain)
    fn()
  }

  const shortcutKey = platform === 'darwin' ? '⌘K' : 'Ctrl+K'

  const steps: GuideStep[] = [
    {
      id: 'model',
      index: 1,
      title: '检查本地模型引擎与隐私策略',
      shortTitle: '1. 模型引擎',
      subtitle: '知序采用「本地优先」架构，所有项目文档与知识卡片都存储在您本机 SQLite 数据库中。',
      done: Boolean(activeProvider),
      doneLabel: activeProvider ? `当前默认：${activeProvider.name.split('（')[0]}` : '待配置',
      icon: <Cpu size={18} />,
      highlights: [
        '本地 Claude Code CLI 和 Codex CLI 直接使用各自的登录配置，模型请求按 CLI 配置发送。',
        '若配置 OpenAI / Claude / Gemini 等云端 API，支持发送前自动脱敏与流式还原。',
        '点击顶部右上角引擎胶囊可随时一键切换模型并测试连通性。'
      ],
      tip: '小贴士：切换默认引擎后，目录提炼、智能答疑、意图推荐与交付物起草会自动同步路由。',
      primaryLabel: '查看 / 测试模型配置',
      onPrimary: () =>
        jumpWithDismiss(() => {
          closeModal()
          setPage('kb')
          setKbTab('settings')
        }),
      secondaryLabel: '快速切换引擎',
      onSecondary: () =>
        jumpWithDismiss(() => {
          setModal({ type: 'quickModel' })
        })
    },
    {
      id: 'project',
      index: 2,
      title: '创建您的首个项目空间',
      shortTitle: '2. 项目空间',
      subtitle: '用项目空间承载不同客户的交付、售前或产品任务，确保客户知识严格隔离、绝不串用。',
      done: hasProject,
      doneLabel: hasProject ? `已创建 ${projects.length} 个项目` : '尚未创建项目',
      icon: <FolderPlus size={18} />,
      highlights: [
        '按「交付实施 / 售前 / 产品」选择工作流剧本，自动生成对应交付阶段链。',
        '可关联标准产品线（首次创建支持直接输入新建），便于沉淀跨项目复用基线。',
        '支持自定义项目标识色，后续在三层知识与计划甘特图中一目了然。'
      ],
      tip: '三层知识架构：项目客户层（严格隔离） · 产品标准层（跨项目共用） · 个人通用层（脱敏沉淀的方法论与习惯）。',
      primaryLabel: hasProject ? '进入项目与计划' : '+ 立即新建首个项目',
      onPrimary: () =>
        jumpWithDismiss(() => {
          if (hasProject) {
            closeModal()
            setPage('projects')
          } else {
            setModal({ type: 'newProject' })
          }
        })
    },
    {
      id: 'source',
      index: 3,
      title: '挂载本地目录，AI 自动梳理关键文档与知识',
      shortTitle: '3. 挂载知识',
      subtitle: '资料留在您原来的文件夹，不用搬家。两阶段防噪音治理，只提炼真正有价值的内容。',
      done: hasSource && hasCards,
      doneLabel:
        hasSource && hasCards
          ? `已挂载 ${sources.length} 目录 · ${cards.length} 张卡片`
          : hasSource
            ? `已挂载 ${sources.length} 目录（待提炼）`
            : '尚未挂载目录',
      icon: <FolderSearch size={18} />,
      highlights: [
        '第一阶段自动编目：自动区分「核心关键文档」与 CSV/备份/录屏链接等低价值噪音，并实时监听文件变更。',
        '标准文档原生预览：在「关键项目文档」区可直接用开源引擎查看 Word / PDF / Excel / Markdown / PPT 原文。',
        '第二阶段自动归纳：模型自动将核心文档精炼为结构化知识卡片直接入库，仅在出现口径冲突时邀您人工裁决。'
      ],
      tip: '长时间提炼时可将弹窗收起，右下角「后台进度浮条」随时可展开查看实时日志与进度。',
      primaryLabel: hasProject ? '立即挂载本地目录' : '先新建项目再挂载',
      onPrimary: () =>
        jumpWithDismiss(() => {
          if (!hasProject) {
            setModal({ type: 'newProject' })
            toast('请先创建 1 个项目空间，再挂载对应的本地项目目录')
          } else {
            setModal({ type: 'folderScan' })
          }
        }),
      secondaryLabel: '前往知识与配置',
      onSecondary: () =>
        jumpWithDismiss(() => {
          closeModal()
          setPage('kb')
          setKbTab('sources')
        })
    },
    {
      id: 'ai',
      index: 4,
      title: '用底部 AI 命令栏：问答、创作与多会话联动',
      shortTitle: '4. AI 助手',
      subtitle: '无需繁琐表单，随时在底部命令栏说出意图，AI 会结合当前页面与近期操作协同完成。',
      done: hasDeliv,
      doneLabel: hasDeliv ? `已产出 ${deliverables.length} 份交付物` : '随时可体验',
      icon: <Sparkles size={18} />,
      highlights: [
        '动态画布与交付物创作：直接说「起草详设文档 / 转 16:9 PPT / 盘点待确认风险」，AI 自动装配专属画布并生成带出处的交付物。',
        '多会话切换与页面联动：点击「会话」可新建独立对话并自由切换，切换历史对话时会自动跳转到对应的工作页面。',
        `支持自然语言批量操作（如「把非冲突裁决的卡片全部归档」）、输入「记住：…」沉淀写作习惯，按 ${shortcutKey} 随时全局搜索。`
      ],
      tip: '针对单份《蓝图 / 详设》等关键文档，还可在文档预览中点击「针对本文档向 AI 提问」进行精准聚焦问答。',
      primaryLabel: '展开 AI 对话栏立即体验',
      onPrimary: () =>
        jumpWithDismiss(() => {
          markDismissed(true)
          closeModal()
          toggleDrawer(true)
        }),
      secondaryLabel: '查看六要素模板中心',
      onSecondary: () =>
        jumpWithDismiss(() => {
          markDismissed(true)
          closeModal()
          setPage('templates')
        })
    }
  ]

  const current = steps[stepIdx] || steps[0]
  const completedCount = steps.filter((s) => s.done).length

  return (
    <div className="modal-backdrop" onClick={finishAndClose}>
      <div className="modal-box onboarding-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="m-head onboarding-head">
          <div className="row gap10">
            <div className="onboarding-badge-ic">
              <BookOpen size={18} />
            </div>
            <div className="col gap2">
              <div className="row gap8">
                <h2>欢迎使用知序 · 新手快速上手指引</h2>
                <span className="pill blue">已完成 {completedCount} / {steps.length} 步</span>
              </div>
              <span className="subtle">
                4 步搭建本地优先的 AI 个人工作台：模型检查 → 项目空间 → 目录知识治理 → AI 协同创作
              </span>
            </div>
          </div>
          <button className="btn ghost sm" onClick={finishAndClose} title="关闭指引">
            <X size={16} />
          </button>
        </div>

        {/* Stepper Rail */}
        <div className="onboarding-rail">
          {steps.map((st, i) => {
            const active = i === stepIdx
            return (
              <button
                key={st.id}
                type="button"
                className={`onboarding-step-tab ${active ? 'active' : ''} ${st.done ? 'done' : ''}`}
                onClick={() => setStepIdx(i)}
              >
                <span className="onboarding-step-num">
                  {st.done ? <CheckCircle2 size={14} /> : st.index}
                </span>
                <span className="col" style={{ textAlign: 'left', minWidth: 0 }}>
                  <strong className="ellipsis">{st.shortTitle}</strong>
                  <span className="subtle ellipsis" style={{ fontSize: 11 }}>
                    {st.doneLabel}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        {/* Active Step Content */}
        <div className="m-body onboarding-body">
          <div className="onboarding-hero">
            <div className="row between wrap gap8">
              <div className="row gap10">
                <div className="onboarding-step-ic">{current.icon}</div>
                <div className="col gap2">
                  <div className="row gap8">
                    <span className="pill blue">第 {current.index} 步 / 共 {steps.length} 步</span>
                    {current.done && (
                      <span className="pill green">
                        <CheckCircle2 size={11} /> 已就绪
                      </span>
                    )}
                  </div>
                  <h3 style={{ fontSize: 16.5, marginTop: 2 }}>{current.title}</h3>
                </div>
              </div>
            </div>
            <p className="subtle" style={{ fontSize: 13, lineHeight: 1.65 }}>
              {current.subtitle}
            </p>
          </div>

          <div className="onboarding-points">
            {current.highlights.map((item, idx) => (
              <div key={idx} className="onboarding-point">
                <span className="onboarding-point-dot">{idx + 1}</span>
                <span>{item}</span>
              </div>
            ))}
          </div>

          <div className="notice blue" style={{ fontSize: 12.5, lineHeight: 1.6 }}>
            <Layers size={14} style={{ flexShrink: 0, marginTop: 2, color: 'var(--brand-text)' }} />
            <span>{current.tip}</span>
          </div>

          <div className="row wrap gap8" style={{ paddingTop: 4 }}>
            <button type="button" className="btn solid" onClick={current.onPrimary}>
              {current.primaryLabel} <ArrowRight size={14} />
            </button>
            {current.secondaryLabel && current.onSecondary && (
              <button type="button" className="btn soft" onClick={current.onSecondary}>
                {current.secondaryLabel}
              </button>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="m-foot between wrap gap10">
          <label className="row gap6 subtle" style={{ fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
            />
            下次启动不再自动弹出（随时可点击右上角「?」重看）
          </label>

          <div className="row gap8">
            <button type="button" className="btn ghost sm" onClick={finishAndClose}>
              跳过指引
            </button>
            {stepIdx > 0 && (
              <button
                type="button"
                className="btn sm"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              >
                上一步
              </button>
            )}
            {stepIdx < steps.length - 1 ? (
              <button
                type="button"
                className="btn solid sm"
                onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
              >
                下一步 <ArrowRight size={13} />
              </button>
            ) : (
              <button type="button" className="btn solid sm" onClick={finishAndClose}>
                <MessageSquare size={13} /> 完成并开始使用
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

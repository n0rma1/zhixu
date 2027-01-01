import React, { useEffect, useRef } from 'react'
import { HelpCircle, Moon, Search, Sun } from 'lucide-react'
import { IPC_EVENTS, type DocClassifyProgressEvent } from '@shared/ipc/channels'
import logoImg from './assets/logo.png'
import { AiCanvas } from './components/AiCanvas'
import { AiDock } from './components/AiDock'
import { JobProgressWidget } from './components/JobProgressWidget'
import { ModalsRoot } from './components/Modals'
import { ONBOARDING_STORAGE_KEY } from './components/OnboardingModal'
import { DeliverablesPage } from './pages/DeliverablesPage'
import { HomePage } from './pages/HomePage'
import { KbPage } from './pages/KbPage'
import { PlanPage } from './pages/PlanPage'
import { ProjectDetailPage, ProjectsPage } from './pages/ProjectsPage'
import { StudioPage } from './pages/StudioPage'
import { TemplatesPage } from './pages/TemplatesPage'
import { observeSourceJobs } from './stores/sourceJobs'
import { useArchive, type ArchiveProgress } from './stores/archive'
import { useDocClassification } from './stores/docClassification'
import { useAppStore } from './stores/appStore'

export const App: React.FC = () => {
  const {
    loading,
    platform,
    theme,
    projects,
    sources,
    cards,
    deliverables,
    conflicts,
    todos,
    providers,
    activePage,
    activeProjectId,
    aiCanvas,
    modal,
    toasts,
    bootstrap,
    toggleTheme,
    setPage,
    toggleDrawer,
    setModal,
    toast
  } = useAppStore()

  const onboardingCheckedRef = useRef(false)

  useEffect(() => {
    document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : ''
  }, [theme])

  useEffect(() => {
    if (loading || onboardingCheckedRef.current) return
    onboardingCheckedRef.current = true
    let dismissed = false
    try {
      dismissed = window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1'
    } catch {
      dismissed = false
    }
    const isFreshWorkspace =
      projects.length === 0 &&
      sources.length === 0 &&
      cards.length === 0 &&
      deliverables.length === 0
    if (!dismissed && isFreshWorkspace && modal.type === 'none') {
      setModal({ type: 'onboarding' })
    }
  }, [loading, projects.length, sources.length, cards.length, deliverables.length, modal.type])

  useEffect(() => {
    bootstrap()

    const unsubs = [
      window.zhixu.on(IPC_EVENTS.APP_SHORTCUT_TRIGGERED, () => toggleDrawer()),
      window.zhixu.on(IPC_EVENTS.ARCHIVE_PROGRESS, (p) => {
        const progress = p as ArchiveProgress
        if (useArchive.getState().sourceId === progress.sourceId) useArchive.setState({progress})
      }),
      observeSourceJobs((job, restored) => {
        if (job.jobType === 'folder_preview') return
        // 静默的本地 0-Token 扫描完成后静默刷新（更新卡片「上次扫描」与编目结果）。
        if (restored || job.status === 'cancelled' || job.status === 'failed' || job.silent) void bootstrap()
        if (job.jobType === 'archive_scan') {
          const archive = useArchive.getState()
          if (!archive.busy && archive.sourceId === job.sourceId) {
            void archive.run(job.sourceId, { action: 'list' })
          }
        }
      }),
      window.zhixu.on(IPC_EVENTS.KB_QUEUE_UPDATED, (event) => {
        if ((event as {archive?:boolean})?.archive && useArchive.getState().busy) return
        bootstrap()
        toast('后台监听发现本地文档变更，目录编目已更新')
      }),
      window.zhixu.on(IPC_EVENTS.KB_CONFLICT_DETECTED, () => {
        bootstrap()
        toast('检测到新的知识口径冲突，请前往「知识与配置 → 知识冲突裁决」拍板')
      }),
      window.zhixu.on(IPC_EVENTS.DOC_CLASSIFY_PROGRESS, (event) => {
        useDocClassification.getState().handleProgress(event as DocClassifyProgressEvent)
      })
    ]

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setModal({ type: 'search' })
      }
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      unsubs.forEach((u) => u())
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const activeProvider = providers.find((p) => p.isDefault) || providers[0]
  const pendingKB = conflicts.length
  const openTodos = todos.filter((t) => !t.done).length
  const dotCls =
    activeProvider?.type === 'ccr' ? '' : activeProvider?.type === 'codex' ? 'purple' : 'amber'

  const isHomeDomain = !aiCanvas && activePage === 'home'
  const isProjectsDomain =
    !aiCanvas && (activePage === 'projects' || activePage === 'project' || activePage === 'plan')
  const isDeliverablesDomain =
    !aiCanvas &&
    (activePage === 'deliverables' || activePage === 'studio' || activePage === 'templates')
  const isKnowledgeDomain = !aiCanvas && (activePage === 'kb' || activePage === 'settings')

  const renderStage = () => {
    if (loading) {
      return <div className="card card-pad subtle">正在初始化本地 SQLite 工作台与三层知识索引…</div>
    }
    if (aiCanvas) {
      return <AiCanvas />
    }
    switch (activePage) {
      case 'home':
        return <HomePage />
      case 'projects':
        return <ProjectsPage />
      case 'project':
        return <ProjectDetailPage key={activeProjectId} />
      case 'plan':
        return <PlanPage />
      case 'deliverables':
        return <DeliverablesPage />
      case 'studio':
        return <StudioPage />
      case 'templates':
        return <TemplatesPage />
      case 'kb':
      case 'settings':
        return <KbPage />
      default:
        return <ProjectsPage />
    }
  }

  return (
    <div className="app-shell">
      {/* V0.3 Glass Topbar with 4-Domain Capsule Navigation */}
      <header className={`topbar ${platform === 'darwin' ? 'mac' : ''}`}>
        <div className="brand-wrap">
          <img src={logoImg} alt="知序" className="brand-logo-img" />
          <div className="brand-title">知序 · 个人工作台</div>
          <span className="brand-tag">V0.3</span>
        </div>

        <nav className="nav-pills" aria-label="主导航">
          <button
            className={`nav-pill ${isHomeDomain ? 'active' : ''}`}
            onClick={() => setPage('home')}
          >
            <span>工作台</span>
          </button>
          <button
            className={`nav-pill ${isProjectsDomain ? 'active' : ''}`}
            onClick={() => setPage('projects')}
          >
            <span>项目与计划</span>
            {openTodos > 0 && <span className="nav-count">{openTodos}</span>}
          </button>
          <button
            className={`nav-pill ${isDeliverablesDomain ? 'active' : ''}`}
            onClick={() => setPage('deliverables')}
          >
            <span>创作与模板</span>
          </button>
          <button
            className={`nav-pill ${isKnowledgeDomain ? 'active' : ''}`}
            onClick={() => setPage('kb')}
          >
            <span>知识与配置</span>
            {pendingKB > 0 && <span className="nav-count amber">{pendingKB}</span>}
          </button>
        </nav>

        <div className="top-spacer" />

        <button
          className="search-pill"
          onClick={() => setModal({ type: 'search' })}
          title="全局检索项目、三层知识、交付物与模板"
        >
          <Search size={13} />
          <span>全局搜索…</span>
          <kbd>{platform === 'darwin' ? '⌘K' : 'Ctrl+K'}</kbd>
        </button>

        <button
          className="status-pill"
          onClick={() => setModal({ type: 'quickModel' })}
          title="点击快速切换模型引擎"
        >
          <span className={`status-dot ${dotCls}`} />
          <span className="ellipsis" style={{ maxWidth: 210 }}>
            {(activeProvider?.name || '本地 Claude Code CLI').split('（')[0]} · 监听 {sources.length} 目录
          </span>
        </button>

        <button
          className="icon-btn"
          onClick={() => setModal({ type: 'onboarding' })}
          title="新手操作指引（快速上手 4 步）"
        >
          <HelpCircle size={16} />
        </button>

        <button
          className="icon-btn"
          onClick={toggleTheme}
          title={theme === 'dark' ? '切换浅色模式' : '切换暗夜模式'}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </header>

      {/* Full-Width Main Stage */}
      <main className="stage">
        <div className="stage-inner">{renderStage()}</div>
      </main>

      {/* Expandable Bottom-Right Background Job Progress Pill & Drawer */}
      <JobProgressWidget />

      {/* V0.3 Bottom Floating AI Command Dock & Collapsible Sheet */}
      <AiDock />

      <ModalsRoot />

      {/* Toasts */}
      <div className="toast-wrap">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}

export default App

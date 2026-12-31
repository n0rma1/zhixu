import { create } from 'zustand'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import type {
  AppSettings,
  ExtractionReport,
  AssistantMessage,
  AssistantSession,
  BootstrapPayload,
  ConflictRecord,
  DataSource,
  Deliverable,
  DynamicCanvasSpec,
  KnowledgeCard,
  ModelProvider,
  PersonalProfile,
  PlanTask,
  Product,
  Project,
  TaskRoute,
  Template,
  TemplateGroup,
  TodoItem,
  UserActionRecord
} from '@shared/types/domain'

export type PageRoute =
  | 'home'
  | 'projects'
  | 'project'
  | 'deliverables'
  | 'studio'
  | 'plan'
  | 'kb'
  | 'templates'
  | 'settings'

export type KbTabKey = 'sources' | 'cards' | 'review' | 'profile' | 'settings' | 'queue' | 'conflicts'

export type ModalState =
  | { type: 'none' }
  | { type: 'onboarding' }
  | { type: 'search' }
  | { type: 'quickModel' }
  | { type: 'addProvider'; providerId?: string }
  | { type: 'newProject' }
  | { type: 'folderScan'; projectId?: string }
  | { type: 'curateSource'; sourceId: string }
  | { type: 'archive'; sourceId: string }
  | { type: 'organize' }
  | { type: 'compose'; kind: import('@shared/knowledge-library').Composition['kind']; ids: string[] }
  | { type: 'extractPersonal' }
  | { type: 'promote'; cardId: string }
  | { type: 'confirmCard'; cardId: string }
  | { type: 'batchConfirmCards'; cardIds: string[] }
  | { type: 'editCard'; cardId: string }
  | { type: 'docViewer'; rawFileId: string; anchor?: string }
  | { type: 'wizard'; templateId?: string; projectId?: string; req?: string; upstreamIds?: string[] }
  | { type: 'export'; deliverableId: string }
  | { type: 'planTask'; taskId?: string }
  | { type: 'planExport' }
  | { type: 'newTodo' }
  | { type: 'weeklyReport'; projectId?: string }
  | { type: 'tplEditor'; templateId?: string; initialDraft?: Partial<Template> }
  | { type: 'sampleImport' }
  | { type: 'habitOptimize' }

export interface ToastItem {
  id: string
  message: string
}

export interface ActiveJobState {
  jobType: 'folder_scan' | 'card_extract'
  sourceId: string
  current: number
  total: number
  file: string
  status: 'running' | 'done'
  startedAt: number
  panelOpen: boolean
  logs: Array<{ idx: number; file: string; time: string }>
}

function readInitialTheme(): 'light' | 'dark' {
  try {
    return window.localStorage.getItem('zhixu_theme') === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

const PAGE_ACTION_LABELS: Record<PageRoute, string> = {
  home: '工作台首页',
  projects: '项目空间列表',
  project: '项目工作现场',
  deliverables: '交付物工作台',
  studio: '创作工作室',
  plan: '计划排期与待办',
  kb: '知识与配置',
  templates: '六要素模板中心',
  settings: '模型与系统设置'
}

const KB_TAB_ACTION_LABELS: Record<string, string> = {
  sources: '目录挂载与关联',
  cards: '三层知识卡片',
  review: '提炼队列与冲突',
  profile: '个人档案与习惯',
  settings: '模型与系统设置'
}

function describeChannelAction(channel: string): string | null {
  switch (channel) {
    case IPC_CHANNELS.SOURCE_CREATE:
      return '挂载新本地目录并完成编目'
    case IPC_CHANNELS.SOURCE_SYNC_NOW:
      return '刷新本地目录分级编目'
    case IPC_CHANNELS.SOURCE_CURATE_FILES:
      return '执行核心文档 AI 知识整理提炼'
    case IPC_CHANNELS.KB_CONFIRM_CARD:
      return '确认待确认项结论并更新知识卡片'
    case IPC_CHANNELS.KB_CARD_TO_TODO:
      return '将知识卡片转为项目待办'
    case IPC_CHANNELS.KB_ARCHIVE_CARD:
      return '归档知识卡片'
    case IPC_CHANNELS.KB_REVIEW_QUEUE:
      return '复核 AI 提炼队列卡片'
    case IPC_CHANNELS.KB_BATCH_APPROVE_QUEUE:
      return '批量采纳提炼队列卡片'
    case IPC_CHANNELS.KB_BATCH_REJECT_QUEUE:
      return '批量清理驳回提炼队列'
    case IPC_CHANNELS.KB_RESOLVE_CONFLICT:
      return '裁决知识版本冲突'
    case IPC_CHANNELS.KB_CONFIRM_PERSONAL:
    case IPC_CHANNELS.KB_CONFIRM_PROMOTE:
      return '脱敏沉淀卡片至个人通用层'
    case IPC_CHANNELS.GENERATION_START_STREAM:
      return '启动 AI 起草交付物'
    case IPC_CHANNELS.DELIVERABLE_SAVE_CONTENT:
      return '保存交付物编辑内容'
    case IPC_CHANNELS.PPT_CONVERT_FROM_DELIVERABLE:
      return '调用 ppt-master 将文档转为 PPT'
    case IPC_CHANNELS.PLAN_UPSERT_TASK:
      return '更新项目计划任务排期'
    case IPC_CHANNELS.TODO_CREATE:
      return '新建待办事项'
    default:
      return null
  }
}

function appendAction(list: UserActionRecord[], action: string): UserActionRecord[] {
  const clean = action.trim()
  if (!clean) return list
  if (list.length > 0 && list[list.length - 1].action === clean) return list
  return [...list.slice(-11), { ts: new Date().toISOString(), action: clean }]
}

interface AppState {
  loading: boolean
  platform: 'darwin' | 'win32' | 'linux'
  appVersion: string
  theme: 'light' | 'dark'
  settings: AppSettings | null
  products: Product[]
  projects: Project[]
  sources: DataSource[]
  library: BootstrapPayload['library']
  extractionReport: ExtractionReport | null
  cards: KnowledgeCard[]
  queue: KnowledgeCard[]
  conflicts: ConflictRecord[]
  templates: Template[]
  deliverables: Deliverable[]
  planTasks: PlanTask[]
  todos: TodoItem[]
  providers: ModelProvider[]
  taskRoutes: TaskRoute[]
  assistantSessions: AssistantSession[]
  activeSessionId: string
  assistantMessages: AssistantMessage[]
  personalProfile: PersonalProfile | null

  // UI Navigation & Filters
  activePage: PageRoute
  activeProjectId: string
  activeDelivId: string
  activePlaybook: TemplateGroup
  kbTab: 'sources' | 'cards' | 'review' | 'profile' | 'settings'
  drawerOpen: boolean
  drawerMode: 'qa' | 'debug'
  drawerScope: 'project' | 'product' | 'personal' | 'all'
  focusDoc: { rawFileId: string; title: string; category: string } | null
  aiCanvas: DynamicCanvasSpec | null
  aiCanvasLoading: boolean
  modal: ModalState
  toasts: ToastItem[]
  activeJob: ActiveJobState | null
  recentActions: UserActionRecord[]

  // Actions
  bootstrap: () => Promise<void>
  applyBootstrap: (data: BootstrapPayload) => void
  invoke: <T = unknown>(channel: string, payload?: unknown) => Promise<T | null>
  recordAction: (action: string) => void
  toggleTheme: () => void
  setPage: (page: PageRoute) => void
  openProject: (projectId: string) => void
  openStudio: (deliverableId: string) => void
  setPlaybook: (pb: TemplateGroup) => void
  setKbTab: (tab: KbTabKey) => void
  toggleDrawer: (open?: boolean) => void
  setDrawerMode: (mode: 'qa' | 'debug') => void
  setDrawerScope: (scope: AppState['drawerScope']) => void
  setFocusDoc: (doc: AppState['focusDoc']) => void
  createAssistantSession: (opts?: { title?: string; focusDoc?: AppState['focusDoc'] }) => Promise<AssistantSession | null>
  switchAssistantSession: (sessionId: string) => void
  deleteAssistantSession: (sessionId: string) => Promise<void>
  setActiveSessionId: (sessionId: string) => void
  setAiCanvas: (canvas: DynamicCanvasSpec | null) => void
  openDynamicCanvas: (
    prompt: string,
    opts?: { projectId?: string; templateId?: string; useLlm?: boolean }
  ) => Promise<void>
  setModal: (modal: ModalState) => void
  closeModal: () => void
  toast: (message: string) => void
  updateJobProgress: (prog: {
    jobType?: 'folder_scan' | 'card_extract'
    sourceId?: string
    current: number
    total: number
    file: string
  }) => void
  toggleJobPanel: (open?: boolean) => void
  dismissJob: () => void
}

function normalizeKbTab(tab: KbTabKey): AppState['kbTab'] {
  if (tab === 'queue' || tab === 'conflicts') return 'review'
  return tab
}

export const useAppStore = create<AppState>((set, get) => ({
  loading: true,
  platform: 'darwin',
  appVersion: '0.3.0',
  theme: readInitialTheme(),
  settings: null,
  products: [],
  projects: [],
  sources: [],
  library: { byId: {}, history: {}, folders: [] },
  extractionReport: null,
  cards: [],
  queue: [],
  conflicts: [],
  templates: [],
  deliverables: [],
  planTasks: [],
  todos: [],
  providers: [],
  taskRoutes: [],
  assistantSessions: [],
  activeSessionId: '',
  assistantMessages: [],
  personalProfile: null,

  activePage: 'projects',
  activeProjectId: '',
  activeDelivId: '',
  activePlaybook: '交付实施',
  kbTab: 'sources',
  drawerOpen: false,
  drawerMode: 'qa',
  drawerScope: 'all',
  focusDoc: null,
  aiCanvas: null,
  aiCanvasLoading: false,
  modal: { type: 'none' },
  toasts: [],
  activeJob: null,
  recentActions: [],

  applyBootstrap(data) {
    set((state) => {
      const sessions = data.assistantSessions || []
      const keepActive = sessions.some((s) => s.id === state.activeSessionId)
      const nextSessionId = keepActive ? state.activeSessionId : sessions[0]?.id || ''
      return {
        loading: false,
        platform: data.platform,
        appVersion: data.appVersion,
        settings: data.settings,
        products: data.products,
        projects: data.projects,
        sources: data.sources,
        library: data.library ?? state.library,
        cards: data.cards,
        queue: data.queue,
        conflicts: data.conflicts,
        templates: data.templates,
        deliverables: data.deliverables,
        planTasks: data.planTasks,
        todos: data.todos,
        providers: data.providers,
        taskRoutes: data.taskRoutes,
        assistantSessions: sessions,
        activeSessionId: nextSessionId,
        assistantMessages: data.assistantMessages,
        personalProfile: data.personalProfile,
        activeProjectId: state.activeProjectId || data.projects[0]?.id || '',
        activeDelivId: state.activeDelivId || data.deliverables[0]?.id || ''
      }
    })
  },

  recordAction(action) {
    set((s) => ({ recentActions: appendAction(s.recentActions, action) }))
  },

  async invoke<T = unknown>(channel: string, payload?: unknown): Promise<T | null> {
    try {
      const res = await window.zhixu.invoke<T>(channel, payload)
      if (!res.ok) {
        get().toast(`操作失败：${res.message}`)
        return null
      }
      const actionNote = describeChannelAction(channel)
      if (actionNote) {
        set((s) => ({ recentActions: appendAction(s.recentActions, actionNote) }))
      }
      return res.data
    } catch (err) {
      get().toast(`通信异常：${err instanceof Error ? err.message : String(err)}`)
      return null
    }
  },

  async bootstrap() {
    const data = await get().invoke<BootstrapPayload>(IPC_CHANNELS.APP_GET_BOOTSTRAP)
    if (data) get().applyBootstrap(data)
    else set({ loading: false })
  },

  toggleTheme() {
    set((s) => {
      const next = s.theme === 'light' ? 'dark' : 'light'
      try {
        window.localStorage.setItem('zhixu_theme', next)
      } catch {
        // ignore storage errors
      }
      return { theme: next }
    })
  },

  setPage: (activePage) =>
    set((s) => {
      if (activePage === 'settings') {
        return {
          activePage: 'kb',
          kbTab: 'settings',
          aiCanvas: null,
          modal: { type: 'none' },
          recentActions: appendAction(s.recentActions, '打开视图：模型与系统设置')
        }
      }
      return {
        activePage,
        aiCanvas: null,
        modal: { type: 'none' },
        kbTab: s.kbTab,
        recentActions: appendAction(
          s.recentActions,
          `切换视图：${PAGE_ACTION_LABELS[activePage] || activePage}`
        )
      }
    }),
  openProject: (activeProjectId) =>
    set((s) => {
      const proj = s.projects.find((p) => p.id === activeProjectId)
      return {
        activeProjectId,
        activePage: 'project',
        aiCanvas: null,
        modal: { type: 'none' },
        recentActions: appendAction(
          s.recentActions,
          `进入项目工作现场：${proj?.name || activeProjectId}`
        )
      }
    }),
  openStudio: (activeDelivId) =>
    set((s) => {
      const doc = s.deliverables.find((d) => d.id === activeDelivId)
      return {
        activeDelivId,
        activePage: 'studio',
        aiCanvas: null,
        modal: { type: 'none' },
        recentActions: appendAction(
          s.recentActions,
          `打开交付物工作室：《${doc?.title || activeDelivId}》`
        )
      }
    }),
  setPlaybook: (activePlaybook) =>
    set((s) => ({
      activePlaybook,
      recentActions: appendAction(s.recentActions, `切换工作流剧本：${activePlaybook}`)
    })),
  setKbTab: (tab) =>
    set((s) => {
      const norm = normalizeKbTab(tab)
      return {
        kbTab: norm,
        recentActions: appendAction(
          s.recentActions,
          `查看知识与配置子页：${KB_TAB_ACTION_LABELS[norm] || norm}`
        )
      }
    }),
  toggleDrawer: (open) =>
    set((s) => ({ drawerOpen: open !== undefined ? open : !s.drawerOpen })),
  setDrawerMode: (drawerMode) =>
    set((s) => ({
      drawerMode,
      recentActions: appendAction(
        s.recentActions,
        `切换 AI 模式：${drawerMode === 'debug' ? '问题排查' : '知识答疑/创作'}`
      )
    })),
  setDrawerScope: (drawerScope) => set({ drawerScope }),
  setFocusDoc: (focusDoc) =>
    set((s) => ({
      focusDoc,
      recentActions: focusDoc
        ? appendAction(s.recentActions, `针对关键文档提问：《${focusDoc.title}》`)
        : s.recentActions
    })),
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  async createAssistantSession(opts) {
    const s = get()
    const created = await s.invoke<AssistantSession>(IPC_CHANNELS.ASSISTANT_CREATE_SESSION, {
      title: opts?.title,
      mode: s.drawerMode,
      scope: s.drawerScope,
      contextPage: s.activePage,
      contextKbTab: s.kbTab,
      contextProjectId: s.activeProjectId || null,
      contextDeliverableId: s.activePage === 'studio' ? s.activeDelivId || null : null,
      contextFocusDoc: opts?.focusDoc ?? null
    })
    if (!created) return null
    await s.bootstrap()
    set((cur) => ({
      activeSessionId: created.id,
      focusDoc: opts?.focusDoc ?? null,
      drawerOpen: true,
      recentActions: appendAction(cur.recentActions, `新建 AI 对话：${created.title}`)
    }))
    get().toast(`已新建对话「${created.title}」`)
    return created
  },
  async deleteAssistantSession(sessionId) {
    const s = get()
    const target = s.assistantSessions.find((x) => x.id === sessionId)
    const ok = await s.invoke(IPC_CHANNELS.ASSISTANT_DELETE_SESSION, { id: sessionId })
    if (!ok) return
    await s.bootstrap()
    const next = get().assistantSessions[0]
    if (next) {
      set({ activeSessionId: next.id, focusDoc: next.contextFocusDoc })
    }
    get().toast(`已删除对话「${target?.title || sessionId}」`)
  },
  switchAssistantSession(sessionId) {
    const s = get()
    const sess = s.assistantSessions.find((x) => x.id === sessionId)
    if (!sess) return

    const msgs = s.assistantMessages.filter((m) => m.sessionId === sessionId)
    const userText = msgs
      .filter((m) => m.role === 'user')
      .map((m) => m.content)
      .join('\n')
    const citationText = msgs
      .flatMap((m) => m.citations || [])
      .map((c) => `${c.title} ${c.origin}`)
      .join('\n')
    const allText = `${sess.title}\n${userText}\n${msgs
      .filter((m) => m.role === 'assistant')
      .map((m) => m.content)
      .join('\n')}\n${citationText}`

    set({
      activeSessionId: sess.id,
      drawerMode: sess.mode,
      drawerScope: sess.scope,
      focusDoc: sess.contextFocusDoc || null
    })

    // Helper: find project explicitly referenced in text, citations, or saved context
    const findReferencedProject = (): Project | undefined => {
      for (const proj of s.projects) {
        const client = proj.profile?.client || ''
        if (
          (proj.name && proj.name.length >= 2 && allText.includes(proj.name)) ||
          (client.length >= 2 && allText.includes(client))
        ) {
          return proj
        }
      }
      // Check cited card's projectId
      for (const m of msgs) {
        for (const cite of m.citations || []) {
          const card = s.cards.find((c) => c.id === cite.cardId)
          if (card?.projectId) {
            const p = s.projects.find((x) => x.id === card.projectId)
            if (p) return p
          }
        }
      }
      if (sess.contextProjectId) {
        return s.projects.find((x) => x.id === sess.contextProjectId)
      }
      return undefined
    }

    let navLabel = ''

    // 1. Referenced Deliverable -> Studio
    const matchedDeliv =
      (sess.contextDeliverableId
        ? s.deliverables.find((d) => d.id === sess.contextDeliverableId)
        : undefined) ||
      s.deliverables.find((d) => d.title && d.title.length >= 3 && allText.includes(d.title))

    if (
      matchedDeliv &&
      (sess.contextPage === 'studio' ||
        (matchedDeliv.title.length >= 3 && allText.includes(matchedDeliv.title)))
    ) {
      s.openStudio(matchedDeliv.id)
      navLabel = `交付物工作室《${matchedDeliv.title}》`
    } else if (sess.contextFocusDoc) {
      // 2. Session focused on a specific key document
      const proj = sess.contextProjectId
        ? s.projects.find((x) => x.id === sess.contextProjectId)
        : undefined
      if (proj) {
        s.openProject(proj.id)
        navLabel = `项目现场「${proj.name}」· 聚焦文档《${sess.contextFocusDoc.title}》`
      } else {
        s.setPage('kb')
        s.setKbTab('sources')
        navLabel = `目录与关键文档 · 聚焦《${sess.contextFocusDoc.title}》`
      }
    } else if (msgs.length > 0) {
      // 3. Content-driven automatic page routing based on conversation topics
      const topicText = `${sess.title}\n${userText}\n${citationText}`
      const mentionsArchiveOrCards =
        /(归档|知识卡片|卡片|冲突裁决生效|批量确认|待确认|沉淀|三层知识|去重)/.test(topicText)
      const mentionsConflictDecision =
        /(冲突|裁决|版本覆盖|矛盾)/.test(topicText) &&
        !/(不是|非|除了).*冲突裁决/.test(topicText)

      if (mentionsConflictDecision && !mentionsArchiveOrCards) {
        s.setPage('kb')
        s.setKbTab('review')
        navLabel = '知识与配置 · 知识冲突裁决'
      } else if (mentionsArchiveOrCards) {
        const proj = findReferencedProject()
        if (sess.contextPage === 'project' && proj) {
          s.openProject(proj.id)
          navLabel = `项目工作现场「${proj.name}」`
        } else {
          s.setPage('kb')
          s.setKbTab('cards')
          navLabel = '知识与配置 · 三层知识卡片'
        }
      } else if (/(目录|挂载|编目|扫描|关键文档|提炼工作流|蓝图|详细设计)/.test(topicText)) {
        const proj = findReferencedProject()
        if (proj && (sess.contextPage === 'project' || topicText.includes(proj.name))) {
          s.openProject(proj.id)
          navLabel = `项目工作现场「${proj.name}」`
        } else {
          s.setPage('kb')
          s.setKbTab('sources')
          navLabel = '知识与配置 · 目录挂载与关键文档'
        }
      } else if (/(待办|计划|甘特|排期|里程碑|周报|截止|延期|逾期)/.test(topicText)) {
        s.setPage('plan')
        navLabel = '计划排期与待办'
      } else if (/(模板|六要素|样例|母版)/.test(topicText)) {
        s.setPage('templates')
        navLabel = '六要素模板中心'
      } else if (/(起草|交付物|PPT|ppt|演示稿|原型|评估表|问题排查报告|方案书)/.test(topicText)) {
        s.setPage('deliverables')
        navLabel = '交付物中心'
      } else if (/(记住[:：]|写作习惯|个人档案|个人偏好)/.test(topicText)) {
        s.setPage('kb')
        s.setKbTab('profile')
        navLabel = '知识与配置 · 个人档案与习惯'
      } else if (/(模型|Codex|Claude|脱敏|API|系统设置|引擎|密钥)/i.test(topicText)) {
        s.setPage('kb')
        s.setKbTab('settings')
        navLabel = '知识与配置 · 模型与系统设置'
      } else {
        const proj = findReferencedProject()
        if (proj) {
          s.openProject(proj.id)
          navLabel = `项目工作现场「${proj.name}」`
        } else if (sess.contextPage) {
          const p = sess.contextPage as PageRoute
          s.setPage(p)
          if (p === 'kb' && sess.contextKbTab) {
            s.setKbTab(sess.contextKbTab as KbTabKey)
            navLabel = `知识与配置 · ${KB_TAB_ACTION_LABELS[sess.contextKbTab] || sess.contextKbTab}`
          } else {
            navLabel = PAGE_ACTION_LABELS[p] || p
          }
        }
      }
    } else if (sess.contextPage) {
      // 4. Empty session fallback: restore saved page context
      if (sess.contextPage === 'project' && sess.contextProjectId) {
        const proj = s.projects.find((x) => x.id === sess.contextProjectId)
        if (proj) {
          s.openProject(proj.id)
          navLabel = `项目工作现场「${proj.name}」`
        }
      } else if (sess.contextPage === 'studio' && sess.contextDeliverableId) {
        const doc = s.deliverables.find((x) => x.id === sess.contextDeliverableId)
        if (doc) {
          s.openStudio(doc.id)
          navLabel = `交付物工作室《${doc.title}》`
        }
      } else {
        const p = sess.contextPage as PageRoute
        s.setPage(p)
        if (p === 'kb' && sess.contextKbTab) {
          s.setKbTab(sess.contextKbTab as KbTabKey)
          navLabel = `知识与配置 · ${KB_TAB_ACTION_LABELS[sess.contextKbTab] || sess.contextKbTab}`
        } else {
          navLabel = PAGE_ACTION_LABELS[p] || p
        }
      }
    }

    get().toast(
      navLabel
        ? `已切换至「${sess.title}」，自动展示「${navLabel}」`
        : `已切换至对话「${sess.title}」`
    )
  },
  setAiCanvas: (aiCanvas) => set({ aiCanvas, aiCanvasLoading: false }),
  async openDynamicCanvas(prompt, opts) {
    const s = get()
    const payload = {
      prompt,
      activePage: s.activePage,
      kbTab: s.kbTab,
      activeProjectId: opts?.projectId ?? (s.activeProjectId || s.projects[0]?.id || null),
      activeDeliverableId: s.activePage === 'studio' ? s.activeDelivId || null : null,
      templateId: opts?.templateId ?? null,
      recentActions: s.recentActions.slice(-8)
    }
    set({
      aiCanvasLoading: true,
      recentActions: appendAction(s.recentActions, `展开 AI 动态画布：${prompt.slice(0, 22)}`)
    })

    // 1. Instant local contextual canvas so stage renders immediately without waiting
    try {
      const fast = await window.zhixu.invoke<DynamicCanvasSpec>(
        IPC_CHANNELS.ASSISTANT_BUILD_CANVAS,
        { ...payload, useLlm: false }
      )
      if (fast.ok && fast.data) {
        set({ aiCanvas: fast.data })
      }
    } catch {
      // ignore
    }

    if (opts?.useLlm === false) {
      set({ aiCanvasLoading: false })
      return
    }

    // 2. Upgrade stage with LLM-assembled Generative UI Canvas Blueprint
    try {
      const res = await window.zhixu.invoke<DynamicCanvasSpec>(
        IPC_CHANNELS.ASSISTANT_BUILD_CANVAS,
        { ...payload, useLlm: true }
      )
      if (res.ok && res.data) {
        set({ aiCanvas: res.data, aiCanvasLoading: false })
        return
      }
    } catch {
      // keep fast canvas
    }
    set({ aiCanvasLoading: false })
  },
  setModal: (modal) =>
    set((s) => {
      let note = ''
      if (modal.type === 'curateSource') {
        const src = s.sources.find((x) => x.id === modal.sourceId)
        note = `打开目录知识整理工作流：${src?.name || ''}`
      } else if (modal.type === 'confirmCard') {
        const c = s.cards.find((x) => x.id === modal.cardId)
        note = `打开待确认项结论确认：${c?.title || ''}`
      } else if (modal.type === 'folderScan') {
        note = '打开挂载本地目录窗口'
      } else if (modal.type === 'wizard') {
        note = '打开可控交付物创作向导'
      }
      return {
        modal,
        recentActions: note ? appendAction(s.recentActions, note) : s.recentActions
      }
    }),
  closeModal: () => set({ modal: { type: 'none' } }),
  updateJobProgress(prog) {
    set((s) => {
      const jobType = prog.jobType === 'card_extract' ? 'card_extract' : 'folder_scan'
      const sourceId = prog.sourceId || s.activeJob?.sourceId || ''
      const isSameJob =
        s.activeJob &&
        s.activeJob.status === 'running' &&
        s.activeJob.jobType === jobType &&
        s.activeJob.sourceId === sourceId &&
        prog.current >= s.activeJob.current
      const prevLogs = isSameJob ? s.activeJob!.logs : []
      const nowStr = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      const nextLogs =
        prevLogs.length > 0 && prevLogs[prevLogs.length - 1].file === prog.file
          ? prevLogs
          : [...prevLogs.slice(-39), { idx: prog.current, file: prog.file, time: nowStr }]
      const isDone = prog.total > 0 && prog.current >= prog.total
      return {
        activeJob: {
          jobType,
          sourceId,
          current: prog.current,
          total: prog.total,
          file: prog.file,
          status: isDone ? 'done' : 'running',
          startedAt: isSameJob ? s.activeJob!.startedAt : Date.now(),
          panelOpen: s.activeJob?.panelOpen ?? false,
          logs: nextLogs
        }
      }
    })
  },
  toggleJobPanel(open) {
    set((s) =>
      s.activeJob
        ? { activeJob: { ...s.activeJob, panelOpen: open !== undefined ? open : !s.activeJob.panelOpen } }
        : s
    )
  },
  dismissJob() {
    set({ activeJob: null })
  },

  toast(message) {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    set((s) => ({ toasts: [...s.toasts, { id, message }] }))
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
    }, 3400)
  }
}))

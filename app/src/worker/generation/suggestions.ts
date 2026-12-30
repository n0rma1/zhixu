import { z } from 'zod'
import type {
  PromptSuggestion,
  PromptSuggestionResponse,
  UserActionRecord
} from '../../shared/types/domain'
import type { Repositories } from '../db/seed'
import type { ModelGateway } from '../models/gateway'

export interface SuggestPromptsInput {
  activePage: string
  kbTab?: string
  activeProjectId?: string | null
  activeDeliverableId?: string | null
  drawerMode?: 'qa' | 'debug'
  recentActions?: UserActionRecord[]
  inputDraft?: string
  forceRefresh?: boolean
  useLlm?: boolean
}

const SuggestionArraySchema = z.array(
  z.object({
    label: z.string().min(2).max(28),
    prompt: z.string().min(4).max(240),
    intent: z.enum(['qa', 'draft', 'debug', 'habit']).default('qa'),
    reason: z.string().min(1).max(80).default('结合当前页面与前置操作推荐')
  })
)

const PAGE_LABELS: Record<string, string> = {
  home: '工作台首页',
  projects: '项目空间列表',
  project: '项目工作现场',
  plan: '计划排期与待办',
  deliverables: '交付物工作台',
  studio: '交付物创作工作室',
  templates: '六要素模板中心',
  kb: '知识与配置',
  settings: '模型与系统设置'
}

const KB_TAB_LABELS: Record<string, string> = {
  sources: '目录挂载与关联',
  cards: '三层知识卡片',
  review: '提炼队列与冲突',
  profile: '个人档案与习惯',
  settings: '模型与系统设置'
}

// Short-lived in-memory cache so repeatedly focusing the input doesn't spam the LLM
const suggestionCache = new Map<string, { expiresAt: number; data: PromptSuggestionResponse }>()
const CACHE_TTL_MS = 25_000

function trimTitle(s: string, max = 14): string {
  const clean = s.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

function buildContextSummary(repos: Repositories, input: SuggestPromptsInput) {
  const projects = repos.projects.listProjects()
  const activeProject =
    (input.activeProjectId ? repos.projects.getProject(input.activeProjectId) : null) ||
    projects[0] ||
    null
  const activeDeliverable = input.activeDeliverableId
    ? repos.deliverables.getDeliverable(input.activeDeliverableId)
    : null

  const projectCards = activeProject
    ? repos.kb.listCards({ projectId: activeProject.id, status: 'active' })
    : repos.kb.listCards({ status: 'active' })
  const pendingConfirmCards = projectCards.filter((c) => c.cardType === '待确认项')
  const sources = repos.kb.listSources()
  const projectSources = activeProject
    ? sources.filter((s) => s.projectId === activeProject.id)
    : sources
  const queue = repos.kb.listQueue()
  const conflicts = repos.kb.listConflicts('open')
  const planTasks = repos.plan.listTasks(activeProject ? { projectId: activeProject.id } : undefined)
  const riskyTasks = planTasks.filter((t) => t.status === '有风险' || t.status === '已阻塞')
  const openTodos = repos.plan.listTodos({
    projectId: activeProject?.id,
    done: false
  })
  const deliverables = activeProject
    ? repos.deliverables.listDeliverables({ projectId: activeProject.id })
    : repos.deliverables.listDeliverables()
  const recentMessages = repos.plan.listAssistantMessages().slice(-4)

  const pageName =
    input.activePage === 'kb' && input.kbTab
      ? `${PAGE_LABELS.kb} · ${KB_TAB_LABELS[input.kbTab] || input.kbTab}`
      : PAGE_LABELS[input.activePage] || input.activePage

  const contextLabel = activeDeliverable && input.activePage === 'studio'
    ? `当前工作室：${trimTitle(activeDeliverable.title, 18)}`
    : activeProject && (input.activePage === 'project' || input.activePage === 'projects')
      ? `${pageName} · ${trimTitle(activeProject.name, 14)}`
      : pageName

  return {
    pageName,
    contextLabel,
    activeProject,
    activeDeliverable,
    projectCards,
    pendingConfirmCards,
    sources,
    projectSources,
    queue,
    conflicts,
    planTasks,
    riskyTasks,
    openTodos,
    deliverables,
    recentMessages
  }
}

export function buildContextBaselineSuggestions(
  repos: Repositories,
  input: SuggestPromptsInput
): { suggestions: PromptSuggestion[]; contextLabel: string } {
  const ctx = buildContextSummary(repos, input)
  const list: PromptSuggestion[] = []
  const projName = ctx.activeProject?.name || ''
  const projShort = trimTitle(projName, 10)
  const lastAction = (input.recentActions || []).slice(-1)[0]?.action || ''

  const pushUnique = (item: PromptSuggestion) => {
    if (list.length >= 4) return
    if (list.some((x) => x.label === item.label)) return
    list.push(item)
  }

  // 1. If user is in Studio editing a specific deliverable
  if (input.activePage === 'studio' && ctx.activeDeliverable) {
    const d = ctx.activeDeliverable
    const dShort = trimTitle(d.title, 12)
    if (d.openItems.filter((o) => !o.converted).length > 0) {
      pushUnique({
        label: `梳理《${dShort}》待确认项`,
        prompt: `请汇总《${d.title}》中所有【待确认】事项，按优先级给出澄清建议与推荐口径`,
        intent: 'qa',
        reason: `当前文档还有 ${d.openItems.filter((o) => !o.converted).length} 条未决待确认项`
      })
    }
    if (d.mode !== 'ppt') {
      pushUnique({
        label: `把《${dShort}》转成汇报 PPT`,
        prompt: `调用 ppt-master 把当前交付物《${d.title}》转换成 16:9 高管汇报 PPT`,
        intent: 'draft',
        reason: '基于当前正在编辑的交付物直接延伸下游演示稿'
      })
    }
    pushUnique({
      label: `核查《${dShort}》引用与漏洞`,
      prompt: `对照三层知识库，检查《${d.title}》是否存在规则遗漏、前后口径矛盾或缺少验收标准的地方`,
      intent: 'qa',
      reason: '针对当前工作室内容做一致性复核'
    })
    pushUnique({
      label: `按《${dShort}》起草下游文档`,
      prompt: `基于当前《${d.title}》已确认的内容，起草下一阶段下游交付物文档`,
      intent: 'draft',
      reason: '承接当前交付物推进项目工作流'
    })
  }

  // 2. If user is in Knowledge Base / Config
  if (input.activePage === 'kb' || input.activePage === 'settings') {
    if (input.kbTab === 'review' && (ctx.queue.length > 0 || ctx.conflicts.length > 0)) {
      if (ctx.conflicts.length > 0) {
        pushUnique({
          label: `分析 ${ctx.conflicts.length} 处知识冲突裁决`,
          prompt: `请对比当前 ${ctx.conflicts.length} 处知识版本冲突的新旧差异，结合最新文档出处给出保留或替代建议`,
          intent: 'qa',
          reason: `当前存在 ${ctx.conflicts.length} 处待处理知识口径冲突`
        })
      }
      if (ctx.queue.length > 0) {
        pushUnique({
          label: `总结队列中值得入库的要点`,
          prompt: `结合当前提炼队列（${ctx.queue.length} 条）与${projName || '项目'}背景，告诉我哪几类知识最值得优先采纳入库`,
          intent: 'qa',
          reason: `当前提炼队列有 ${ctx.queue.length} 条待复核卡片`
        })
      }
    }
    if (ctx.pendingConfirmCards.length > 0) {
      const firstTitle = trimTitle(ctx.pendingConfirmCards[0].title, 10)
      pushUnique({
        label: `梳理 ${ctx.pendingConfirmCards.length} 条待确认知识`,
        prompt: `列出${projName ? `「${projName}」` : '当前'}全部 ${ctx.pendingConfirmCards.length} 条待确认知识（如「${firstTitle}」），整理成发给客户/研发的确认清单`,
        intent: 'qa',
        reason: `检测到 ${ctx.pendingConfirmCards.length} 张「待确认项」卡片尚未拍板`
      })
    }
    if (ctx.projectSources.length > 0) {
      const srcName = trimTitle(ctx.projectSources[0].name, 10)
      pushUnique({
        label: `提炼「${srcName}」核心架构`,
        prompt: `基于已挂载目录「${ctx.projectSources[0].name}」中的核心知识卡片，总结本项目的核心业务规则、接口边界与主要风险`,
        intent: 'qa',
        reason: `基于已挂载目录「${ctx.projectSources[0].name}」`
      })
    }
  }

  // 3. If user is in Project Space / Project Detail / Plan
  if (input.activePage === 'project' || input.activePage === 'projects' || input.activePage === 'plan') {
    if (ctx.riskyTasks.length > 0) {
      const riskName = trimTitle(ctx.riskyTasks[0].name, 11)
      pushUnique({
        label: `排查风险任务「${riskName}」`,
        prompt: `针对当前有风险/阻塞的任务「${ctx.riskyTasks[0].name}」，结合项目知识与历史经验给出排障与纠偏建议`,
        intent: 'debug',
        reason: `计划中存在 ${ctx.riskyTasks.length} 项风险或阻塞任务`
      })
    }
    if (projName) {
      if (ctx.pendingConfirmCards.length > 0) {
        pushUnique({
          label: `整理「${projShort}」待澄清清单`,
          prompt: `汇总项目「${projName}」当前的 ${ctx.pendingConfirmCards.length} 条待确认项与未决风险，生成一页可直接发送给客户确认的清单`,
          intent: 'qa',
          reason: `项目「${projName}」有 ${ctx.pendingConfirmCards.length} 条待确认项`
        })
      }
      pushUnique({
        label: `为「${projShort}」起草核心交付物`,
        prompt: `结合项目「${projName}」已沉淀的知识卡片，起草当前阶段的核心交付文档`,
        intent: 'draft',
        reason: `当前聚焦项目「${projName}」（${ctx.activeProject?.line || ''}）`
      })
      if (ctx.openTodos.length > 0) {
        pushUnique({
          label: `按优先级排布 ${ctx.openTodos.length} 条待办`,
          prompt: `帮我梳理项目「${projName}」当前 ${ctx.openTodos.length} 条未完成待办的先后顺序与依赖关系，输出今日行动建议`,
          intent: 'qa',
          reason: `当前项目还有 ${ctx.openTodos.length} 条未完成待办`
        })
      }
    }
  }

  // 4. If user is in Deliverables or Templates
  if (input.activePage === 'deliverables' || input.activePage === 'templates') {
    if (projName) {
      pushUnique({
        label: `起草「${projShort}」需求/设计稿`,
        prompt: `基于项目「${projName}」的三层知识与已确认上游文档，起草一份结构化交付需求或详细设计文档`,
        intent: 'draft',
        reason: '在创作域中快速启动免表单起草'
      })
    }
    if (ctx.deliverables.length > 0) {
      const latest = ctx.deliverables[0]
      pushUnique({
        label: `将《${trimTitle(latest.title, 10)}》转 PPT`,
        prompt: `调用 ppt-master 把《${latest.title}》转换为 16:9 汇报演示 PPT`,
        intent: 'draft',
        reason: `基于最近更新的交付物《${latest.title}》`
      })
    }
  }

  // 5. React to the user's most recent action explicitly if relevant
  if (lastAction && list.length < 4) {
    if (/编目|扫描|整理|目录/.test(lastAction)) {
      pushUnique({
        label: '核对刚整理的目录核心要点',
        prompt: `结合我刚刚完成的目录编目与知识整理操作，梳理出最关键的 5 条业务规则与潜在待确认点`,
        intent: 'qa',
        reason: `延续前置操作：${trimTitle(lastAction, 24)}`
      })
    } else if (/确认|待确认/.test(lastAction)) {
      pushUnique({
        label: '同步已确认结论到交付文档',
        prompt: `检查我刚刚确认的知识结论，说明需要同步更新哪几份现有交付物或计划任务`,
        intent: 'qa',
        reason: `延续前置操作：${trimTitle(lastAction, 24)}`
      })
    }
  }

  // 6. Debug-mode / General grounded fallbacks to ensure 4 crisp pills
  if (input.drawerMode === 'debug') {
    pushUnique({
      label: '关联知识与源码定位报错',
      prompt: `结合${projName ? `项目「${projName}」的` : ''}知识卡片与历史排查经验，梳理排查定位步骤并准备归档排查报告`,
      intent: 'debug',
      reason: '当前处于问题排查模式'
    })
  }
  if (ctx.projectCards.length > 0) {
    pushUnique({
      label: `汇总${projShort || '当前'}核心业务规则`,
      prompt: `帮我汇总${projName ? `项目「${projName}」` : '当前知识库'}中最核心的业务规则、边界条件与引用出处`,
      intent: 'qa',
      reason: `当前已有 ${ctx.projectCards.length} 张活跃知识卡片可检索`
    })
  }
  pushUnique({
    label: '起草一份新的项目交付物',
    prompt: `基于${projName ? `项目「${projName}」的` : '当前'}三层知识库，帮我起草一份交付需求规格书或方案文档`,
    intent: 'draft',
    reason: '通过动态画布免表单起草'
  })
  pushUnique({
    label: '沉淀一条我的个人写作习惯',
    prompt: '记住：写需求和设计文档时，每条核心规则必须附带可验证的验收标准与异常边界说明',
    intent: 'habit',
    reason: '持久化到个人通用层并在后续自动生效'
  })

  return { suggestions: list.slice(0, 4), contextLabel: ctx.contextLabel }
}

export async function generateContextualSuggestions(
  repos: Repositories,
  gateway: ModelGateway | null,
  input: SuggestPromptsInput
): Promise<PromptSuggestionResponse> {
  const ctx = buildContextSummary(repos, input)
  const baseline = buildContextBaselineSuggestions(repos, input)

  const recentActions = (input.recentActions || []).slice(-8)
  const cacheKey = JSON.stringify({
    page: input.activePage,
    kbTab: input.kbTab || '',
    proj: ctx.activeProject?.id || '',
    deliv: ctx.activeDeliverable?.id || '',
    mode: input.drawerMode || 'qa',
    cards: ctx.projectCards.length,
    pending: ctx.pendingConfirmCards.length,
    queue: ctx.queue.length,
    conflicts: ctx.conflicts.length,
    actions: recentActions.map((a) => a.action).slice(-4),
    draft: (input.inputDraft || '').trim().slice(0, 40)
  })

  if (!input.forceRefresh) {
    const cached = suggestionCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data
    }
  }

  if (input.useLlm === false || !gateway) {
    return {
      suggestions: baseline.suggestions,
      source: 'context',
      contextLabel: baseline.contextLabel
    }
  }

  // Build compact grounded prompt for the active LLM
  const contextDoc = [
    `当前页面：${ctx.pageName}`,
    `当前助手模式：${input.drawerMode === 'debug' ? '问题排查模式' : '知识答疑/创作模式'}`,
    ctx.activeProject
      ? `当前项目：${ctx.activeProject.name}（工作线：${ctx.activeProject.line}；阶段状态：${ctx.activeProject.profile.status || '进行中'}）`
      : '当前项目：暂无（未创建或未选中）',
    ctx.activeDeliverable
      ? `正在编辑的交付物：《${ctx.activeDeliverable.title}》（形态：${ctx.activeDeliverable.mode}，状态：${ctx.activeDeliverable.status}，未决待确认项：${ctx.activeDeliverable.openItems.filter((o) => !o.converted).length} 条）`
      : '',
    `数据概况：活跃卡片 ${ctx.projectCards.length} 张（其中待确认项 ${ctx.pendingConfirmCards.length} 张）、挂载目录 ${ctx.projectSources.length} 个、提炼队列 ${ctx.queue.length} 条、知识冲突 ${ctx.conflicts.length} 处、风险/阻塞任务 ${ctx.riskyTasks.length} 项、未完成待办 ${ctx.openTodos.length} 条。`,
    ctx.pendingConfirmCards.length > 0
      ? `待确认项样本：${ctx.pendingConfirmCards
          .slice(0, 4)
          .map((c) => `「${c.title}」`)
          .join('、')}`
      : '',
    ctx.projectCards.length > 0
      ? `近期活跃卡片标题：${ctx.projectCards
          .slice(0, 6)
          .map((c) => `[${c.cardType}]${c.title}`)
          .join('；')}`
      : '',
    ctx.deliverables.length > 0
      ? `项目已有交付物：${ctx.deliverables
          .slice(0, 4)
          .map((d) => `《${d.title}》(${d.mode})`)
          .join('、')}`
      : '',
    recentActions.length > 0
      ? `用户最近前置操作轨迹（按时间先后）：\n${recentActions.map((a, i) => `${i + 1}. ${a.action}`).join('\n')}`
      : '用户最近前置操作轨迹：刚进入工作台',
    input.inputDraft?.trim() ? `用户输入框已键入半句：${input.inputDraft.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 7500)
    const llmRes = await gateway.completeText({
      taskType: 'qa',
      jsonMode: true,
      maxTokens: 480,
      temperature: 0.35,
      signal: controller.signal,
      messages: [
        {
          role: 'system',
          content: `你是知序桌面工作台的 AI 意图预测引擎。请结合用户「当前所在页面」「真实项目/文档/待确认项/冲突上下文」以及「最近前置操作轨迹」，预测用户最可能想立刻执行的 4 个高频动作或问题。
要求：
1. 必须紧扣上面给出的真实项目名、文档名、卡片主题或前置操作，禁止输出空泛套话！
2. 仅输出严格 JSON 数组（共 4 项），不要任何 Markdown 包裹或额外解释：
[
  {
    "label": "按钮展示短文案（8-18字，清晰具体）",
    "prompt": "用户点击后实际发送给 AI 的完整指令（20-80字）",
    "intent": "qa | draft | debug | habit",
    "reason": "一句话说明为什么推荐这一条（关联当前页面或前置操作，<=30字）"
  }
]
3. 若用户想新建/起草文档或转 PPT，intent 填 "draft" 且 prompt 包含「起草」或「生成/转成 PPT」；若用于排查报错或风险，intent 填 "debug"；若用于沉淀写作习惯，intent 填 "habit" 且 prompt 以「记住：」开头；其余知识问答/汇总/核对填 "qa"。`
        },
        {
          role: 'user',
          content: contextDoc
        }
      ]
    })
    clearTimeout(timer)

    const match = llmRes.text.match(/\[[\s\S]*\]/)
    if (match) {
      const parsed = SuggestionArraySchema.safeParse(JSON.parse(match[0]))
      if (parsed.success && parsed.data.length > 0) {
        const result: PromptSuggestionResponse = {
          suggestions: parsed.data.slice(0, 4),
          source: 'llm',
          contextLabel: baseline.contextLabel
        }
        suggestionCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: result })
        return result
      }
    }
  } catch {
    // Graceful fallback to real-data context baseline
  }

  const fallbackResult: PromptSuggestionResponse = {
    suggestions: baseline.suggestions,
    source: 'context',
    contextLabel: baseline.contextLabel
  }
  suggestionCache.set(cacheKey, { expiresAt: Date.now() + 8_000, data: fallbackResult })
  return fallbackResult
}

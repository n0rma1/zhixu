import { z } from 'zod'
import type {
  CanvasBlock,
  CanvasKind,
  DynamicCanvasSpec,
  KnowledgeCard,
  UserActionRecord
} from '../../shared/types/domain'
import type { Repositories } from '../db/seed'
import type { ModelGateway } from '../models/gateway'
import { detectComposerIntent } from './intent'

export interface BuildCanvasInput {
  prompt: string
  activePage?: string
  kbTab?: string
  activeProjectId?: string | null
  activeDeliverableId?: string | null
  templateId?: string | null
  recentActions?: UserActionRecord[]
  useLlm?: boolean
}

const MetricsBlockSchema = z.object({
  type: z.literal('metrics'),
  title: z.string().optional(),
  items: z
    .array(
      z.object({
        label: z.string(),
        value: z.string(),
        tone: z.enum(['brand', 'green', 'amber', 'red', 'neutral']).optional(),
        sub: z.string().optional()
      })
    )
    .min(1)
    .max(6)
})

const SummaryBlockSchema = z.object({
  type: z.literal('summary'),
  title: z.string(),
  body: z.string(),
  tone: z.enum(['blue', 'green', 'amber', 'neutral']).optional(),
  bullets: z.array(z.string()).max(6).optional()
})

const ClarifyBlockSchema = z.object({
  type: z.literal('clarify'),
  title: z.string(),
  questions: z
    .array(
      z.object({
        id: z.string().optional(),
        question: z.string(),
        options: z.array(z.string()).min(2).max(4),
        selectedIndex: z.number().int().min(0).default(0),
        reason: z.string().optional()
      })
    )
    .min(1)
    .max(4)
})

const OutlineBlockSchema = z.object({
  type: z.literal('outline'),
  title: z.string(),
  templateId: z.string().optional(),
  deliverableTitle: z.string().optional(),
  sections: z
    .array(
      z.object({
        title: z.string(),
        guide: z.string().default('结合三层知识编写'),
        checked: z.boolean().default(true)
      })
    )
    .min(1)
    .max(12)
})

const ComparisonBlockSchema = z.object({
  type: z.literal('comparison'),
  title: z.string(),
  columns: z.array(z.string()).min(2).max(6),
  rows: z.array(z.array(z.string())).min(1).max(10),
  recommendation: z.string().optional()
})

const ActionListBlockSchema = z.object({
  type: z.literal('actionList'),
  title: z.string(),
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        title: z.string(),
        detail: z.string(),
        badge: z.string().optional(),
        tone: z.enum(['amber', 'red', 'blue', 'green']).optional(),
        actionKind: z.enum(['confirmCard', 'toTodo', 'openStudio', 'curateSource']).default('toTodo'),
        targetId: z.string().optional(),
        dueDate: z.string().optional()
      })
    )
    .min(1)
    .max(8)
})

const LlmCanvasOutputSchema = z.object({
  canvasKind: z.enum(['draft', 'analysis', 'compare', 'review', 'ppt']),
  title: z.string().min(2).max(60),
  subtitle: z.string().max(120).default('AI 按意图动态装配的临时工作台'),
  intentSummary: z.string().max(180).default(''),
  layout: z.enum(['two-column', 'single-column']).default('two-column'),
  templateId: z.string().nullable().optional(),
  primaryBlocks: z.array(
    z.union([
      MetricsBlockSchema,
      SummaryBlockSchema,
      ClarifyBlockSchema,
      OutlineBlockSchema,
      ComparisonBlockSchema,
      ActionListBlockSchema
    ])
  ),
  secondaryBlocks: z
    .array(
      z.union([
        MetricsBlockSchema,
        SummaryBlockSchema,
        ClarifyBlockSchema,
        OutlineBlockSchema,
        ComparisonBlockSchema,
        ActionListBlockSchema
      ])
    )
    .default([]),
  primaryAction: z
    .object({
      kind: z.enum(['generateDeliverable', 'convertPpt', 'saveAnalysisCard', 'createTodos']),
      label: z.string()
    })
    .optional()
})

function inferCanvasKind(prompt: string, templateMode?: string): CanvasKind {
  const t = prompt.trim()
  if (/ppt|演示稿|汇报稿|蓝图.*ppt|ppt-master|幻灯片/i.test(t) || templateMode === 'ppt') {
    return 'ppt'
  }
  if (/对比|差异|比较|口径.*冲突|冲突|方案\s*A|选型|矩阵/.test(t)) {
    return 'compare'
  }
  if (/待确认|风险|阻塞|盘点|梳理.*清单|未决|待办|跟进|健康度/.test(t)) {
    return 'review'
  }
  if (/起草|编写|生成|制作|新建|写一份|草拟|文档|规格|详细设计|评估表|测试用例|问卷|手册|PRD/i.test(t)) {
    return 'draft'
  }
  return 'analysis'
}

function buildEvidenceBlock(cards: KnowledgeCard[], title = '已关联的三层知识证据'): CanvasBlock | null {
  if (cards.length === 0) return null
  return {
    type: 'evidence',
    title,
    cards: cards.slice(0, 6).map((c) => ({
      cardId: c.id,
      tier: c.tier,
      cardType: c.cardType,
      title: c.title,
      snippet: c.content.slice(0, 140),
      origin: c.originLabel
    }))
  }
}

export function buildContextualFallbackCanvas(
  repos: Repositories,
  input: BuildCanvasInput
): DynamicCanvasSpec {
  const prompt = (input.prompt || '').trim()
  const detected = detectComposerIntent(repos, {
    text: prompt,
    projectId: input.activeProjectId || undefined,
    templateId: input.templateId || undefined
  })
  const project = detected.project
  const tpl = detected.template
  const kind = inferCanvasKind(prompt, input.templateId ? tpl?.mode : undefined)

  const projectCards = project
    ? repos.kb.listCards({ projectId: project.id, status: 'active' })
    : repos.kb.listCards({ status: 'active' })
  const searchedCards = prompt
    ? repos.kb
        .searchCardsScoped({
          query: prompt,
          scope: project ? 'project' : 'all',
          projectId: project?.id ?? null,
          productId: project?.productId ?? null,
          limit: 6
        })
        .map((r) => r.card)
    : []
  const mergedCardsMap = new Map<string, KnowledgeCard>()
  for (const c of [...searchedCards, ...projectCards]) {
    if (!mergedCardsMap.has(c.id)) mergedCardsMap.set(c.id, c)
  }
  const relevantCards = Array.from(mergedCardsMap.values()).slice(0, 8)
  const pendingCards = projectCards.filter((c) => c.cardType === '待确认项')
  const conflicts = repos.kb
    .listConflicts('open')
    .filter((cf) => !project || cf.projectId === project.id)
  const tasks = repos.plan.listTasks(project ? { projectId: project.id } : undefined)
  const riskyTasks = tasks.filter((t) => t.status === '有风险' || t.status === '已阻塞')
  const openTodos = repos.plan.listTodos({ projectId: project?.id, done: false })
  const sources = repos.kb.listSources().filter((s) => !project || s.projectId === project.id)
  const deliverables = repos.deliverables.listDeliverables(
    project ? { projectId: project.id } : undefined
  )
  const evidenceBlock = buildEvidenceBlock(relevantCards)

  // 1. Review / Risk & Pending Items Triage Canvas
  if (kind === 'review') {
    const primaryBlocks: CanvasBlock[] = [
      {
        type: 'metrics',
        title: `${project ? `${project.name} · ` : ''}当前治理与风险总览`,
        items: [
          {
            label: '待确认知识项',
            value: `${pendingCards.length} 条`,
            tone: pendingCards.length > 0 ? 'amber' : 'green',
            sub: pendingCards.length > 0 ? '建议拍板定稿或转待办' : '已全部确认'
          },
          {
            label: '口径冲突',
            value: `${conflicts.length} 处`,
            tone: conflicts.length > 0 ? 'red' : 'green',
            sub: conflicts.length > 0 ? '需人工裁决新旧口径' : '无口径冲突'
          },
          {
            label: '风险/阻塞任务',
            value: `${riskyTasks.length} 项`,
            tone: riskyTasks.length > 0 ? 'red' : 'brand',
            sub: `总计划 ${tasks.length} 项`
          },
          {
            label: '未完成待办',
            value: `${openTodos.length} 条`,
            tone: 'brand',
            sub: `活跃卡片 ${projectCards.length} 张`
          }
        ]
      }
    ]

    const actionItems: Extract<CanvasBlock, { type: 'actionList' }>['items'] = []
    for (const c of pendingCards.slice(0, 5)) {
      actionItems.push({
        id: `act_card_${c.id}`,
        title: c.title,
        detail: c.content.slice(0, 120),
        badge: '待确认项',
        tone: 'amber',
        actionKind: 'confirmCard',
        targetId: c.id
      })
    }
    for (const t of riskyTasks.slice(0, 3)) {
      actionItems.push({
        id: `act_task_${t.id}`,
        title: `风险任务：${t.name}`,
        detail: t.note || `状态：${t.status} · 进度 ${t.pct}% · 负责人：${t.role}`,
        badge: t.status,
        tone: 'red',
        actionKind: 'toTodo',
        dueDate: t.endDate
      })
    }
    if (actionItems.length === 0 && sources.length > 0) {
      actionItems.push({
        id: `act_src_${sources[0].id}`,
        title: `从目录「${sources[0].name}」精选核心文档提炼`,
        detail: '当前尚无待确认项，可进入目录整理工作流提炼核心规则与风险点。',
        badge: '知识整理',
        tone: 'blue',
        actionKind: 'curateSource',
        targetId: sources[0].id
      })
    }
    if (actionItems.length > 0) {
      primaryBlocks.push({
        type: 'actionList',
        title: '建议立即处理的事项清单（点击原地确认或转待办）',
        items: actionItems
      })
    } else {
      primaryBlocks.push({
        type: 'summary',
        title: '当前项目运行健康',
        tone: 'green',
        body: '未检测到未决待确认项、版本冲突或阻塞任务，可以直接推进下一阶段交付物编写。'
      })
    }

    const secondaryBlocks: CanvasBlock[] = []
    if (conflicts.length > 0) {
      secondaryBlocks.push({
        type: 'comparison',
        title: '待裁决口径冲突对照',
        columns: ['业务对象', '已有旧版', '最新扫描新版'],
        rows: conflicts.slice(0, 4).map((cf) => [
          cf.businessObject,
          cf.oldCard?.content.slice(0, 48) || '—',
          cf.newCard?.content.slice(0, 48) || '—'
        ]),
        recommendation: conflicts[0].aiAdvice
      })
    }
    if (evidenceBlock) secondaryBlocks.push(evidenceBlock)

    return {
      id: `cvs_${Date.now()}`,
      canvasKind: 'review',
      title: `${project ? `${project.name} · ` : ''}风险与待确认事项盘点台`,
      subtitle: '基于真实三层知识卡片、版本冲突与计划排期动态装配',
      intentSummary: prompt || '盘点当前项目风险与待确认事项',
      source: 'context',
      projectId: project?.id ?? null,
      templateId: null,
      prompt,
      layout: 'two-column',
      primaryBlocks,
      secondaryBlocks,
      primaryAction: {
        kind: 'saveAnalysisCard',
        label: '沉淀盘点结论至知识库'
      }
    }
  }

  // 2. Compare / Diff Matrix Canvas
  if (kind === 'compare') {
    const compRows: string[][] =
      conflicts.length > 0
        ? conflicts.slice(0, 5).map((cf) => [
            cf.businessObject,
            cf.oldCard?.content.slice(0, 60) || '—',
            cf.newCard?.content.slice(0, 60) || '—',
            cf.aiAdvice.slice(0, 48)
          ])
        : relevantCards.slice(0, 5).map((c) => [
            c.title,
            c.cardType,
            c.content.slice(0, 65),
            c.originLabel
          ])

    const primaryBlocks: CanvasBlock[] = [
      {
        type: 'comparison',
        title: conflicts.length > 0 ? '新旧口径 / 方案差异对照矩阵' : '关联规则与方案要点对照表',
        columns:
          conflicts.length > 0
            ? ['对比项', '已有口径', '最新口径', '处理建议']
            : ['主题', '类型', '核心规则/内容', '来源出处'],
        rows:
          compRows.length > 0
            ? compRows
            : [['暂无足够对比数据', '建议先在「知识与配置」整理核心文档后再发起对比', '—', '—']],
        recommendation:
          conflicts.length > 0
            ? conflicts[0].aiAdvice
            : '建议结合上方对照确认最终采用口径，并沉淀为「关键决策」卡片供下游交付物引用。'
      }
    ]
    const secondaryBlocks: CanvasBlock[] = []
    if (evidenceBlock) secondaryBlocks.push(evidenceBlock)

    return {
      id: `cvs_${Date.now()}`,
      canvasKind: 'compare',
      title: `${project ? `${project.name} · ` : ''}差异对照与决策画布`,
      subtitle: '自动聚合相关知识与口径差异，辅助快速拍板',
      intentSummary: prompt,
      source: 'context',
      projectId: project?.id ?? null,
      templateId: null,
      prompt,
      layout: secondaryBlocks.length > 0 ? 'two-column' : 'single-column',
      primaryBlocks,
      secondaryBlocks,
      primaryAction: {
        kind: 'saveAnalysisCard',
        label: '保存对比结论为决策卡片'
      }
    }
  }

  // 3. PPT Canvas
  if (kind === 'ppt') {
    const pptTpl = repos.templates.listTemplates().find((t) => t.mode === 'ppt') || tpl
    const primaryBlocks: CanvasBlock[] = [
      {
        type: 'summary',
        title: 'ppt-master · 16:9 原生矢量演示管线已就绪',
        tone: 'blue',
        body: '可从已有交付物一键提炼为 16:9 汇报 PPT，或按右侧预排页面大纲直接起草新演示稿（导出 .pptx 全元素可二次编辑并附带演讲者备注）。'
      },
      {
        type: 'actionList',
        title: '已有交付物（点击直接进入工作室或转为 PPT）',
        items:
          deliverables.length > 0
            ? deliverables.slice(0, 5).map((d) => ({
                id: `ppt_src_${d.id}`,
                title: d.title,
                detail: `${d.mode.toUpperCase()} · V${d.currentVersionNum} · ${d.citations.length} 条引用`,
                badge: d.mode === 'ppt' ? '已有 PPT' : '可转 PPT',
                tone: d.mode === 'ppt' ? 'green' : 'blue',
                actionKind: 'openStudio' as const,
                targetId: d.id
              }))
            : [
                {
                  id: 'ppt_empty',
                  title: '暂无已有文档，可直接按右侧大纲起草全新 16:9 PPT',
                  detail: '点击下方主按钮即可生成并在 ppt-master 工作室中预览编辑',
                  badge: '新建演示稿',
                  tone: 'blue',
                  actionKind: 'toTodo' as const
                }
              ]
      }
    ]
    const secondaryBlocks: CanvasBlock[] = [
      {
        type: 'outline',
        title: '预排 PPT 页面大纲',
        templateId: pptTpl?.id || 'blueprint',
        deliverableTitle: project ? `${project.name} · 汇报蓝图 PPT` : '项目汇报蓝图 PPT',
        sections: (pptTpl?.sections || []).map((s) => ({
          title: s.title,
          guide: s.guide,
          checked: true
        }))
      }
    ]
    if (evidenceBlock) secondaryBlocks.push(evidenceBlock)

    return {
      id: `cvs_${Date.now()}`,
      canvasKind: 'ppt',
      title: 'ppt-master · 16:9 演示装配画布',
      subtitle: '支持文档一键转 PPT 或免表单直接起草新演示稿',
      intentSummary: prompt,
      source: 'context',
      projectId: project?.id ?? null,
      templateId: pptTpl?.id || 'blueprint',
      prompt,
      layout: 'two-column',
      primaryBlocks,
      secondaryBlocks,
      primaryAction: {
        kind: 'generateDeliverable',
        label: '✦ 生成 16:9 PPT 并打开工作室 →'
      }
    }
  }

  // 4. Draft / Analysis Canvas (Default high-craft assembly)
  const clarifyQuestions: Extract<CanvasBlock, { type: 'clarify' }>['questions'] = []
  if (conflicts.length > 0) {
    clarifyQuestions.push({
      id: 'q_conflict',
      question: `检测到「${conflicts[0].businessObject}」存在新旧口径差异，本次以哪一版为准？`,
      options: ['优先采用最新扫描口径并注明变更', '保留旧口径并标【待确认】', '设计为可配置参数兼容两种情况'],
      selectedIndex: 0,
      reason: '来自当前项目真实未决冲突'
    })
  } else if (pendingCards.length > 0) {
    clarifyQuestions.push({
      id: 'q_pending',
      question: `当前项目有 ${pendingCards.length} 条待确认项（如「${pendingCards[0].title.slice(0, 18)}」），如何写入文档？`,
      options: ['统一保留【待确认】高亮并汇总到待确认清单', '给出推荐建议口径并标注待客户拍板', '暂不纳入本次范围'],
      selectedIndex: 0,
      reason: '来自当前项目真实待确认卡片'
    })
  }
  clarifyQuestions.push({
    id: 'q_depth',
    question: '本次输出的详略程度与引用风格？',
    options: ['精准附带三层知识出处与源码/文件锚点（推荐）', '高管/客户视角结论先行，精简技术细节'],
    selectedIndex: 0,
    reason: '控制正文风格与溯源密度'
  })

  const primaryBlocks: CanvasBlock[] = [
    {
      type: 'summary',
      title: kind === 'draft' ? '免重表单 · AI 已自动备齐创作上下文' : '基于三层知识的综合洞察',
      tone: 'blue',
      body:
        kind === 'draft'
          ? `已为你匹配模板《${tpl?.name || '交付需求文档'}》，自动装配 ${relevantCards.length} 张相关三层知识卡片与 ${deliverables.filter((d) => d.status === 'confirmed').length} 份已确认上游交付物。确认下方细节后即可一键生成。`
          : `围绕你的意图「${prompt}」，已检索到 ${relevantCards.length} 张相关知识卡片（含 ${pendingCards.length} 条待确认项），建议结合右侧证据确认要点或直接起草沉淀文档。`,
      bullets: relevantCards.slice(0, 3).map((c) => `[${c.cardType}] ${c.title}：${c.content.slice(0, 56)}`)
    },
    {
      type: 'clarify',
      title: '动笔前快速确认关键决策（点选即自动注入生成指令）',
      questions: clarifyQuestions
    }
  ]

  const secondaryBlocks: CanvasBlock[] = [
    {
      type: 'outline',
      title: `预排章节 / 列大纲（${tpl?.sections.length || 0} 项）`,
      templateId: tpl?.id || 'spec',
      deliverableTitle: project ? `${project.name} · ${tpl?.name || '交付物'}` : tpl?.name || '新交付物',
      sections: (tpl?.sections || []).map((s) => ({
        title: s.title,
        guide: s.guide,
        checked: true
      }))
    }
  ]
  if (evidenceBlock) secondaryBlocks.push(evidenceBlock)

  return {
    id: `cvs_${Date.now()}`,
    canvasKind: kind,
    title:
      kind === 'draft'
        ? `智能装配画布 · ${tpl?.name || '交付物'}`
        : `动态分析画布 · ${project?.name || '三层知识工作台'}`,
    subtitle: `已关联 ${relevantCards.length} 张三层知识卡片${pendingCards.length ? ` · ${pendingCards.length} 条待确认` : ''}`,
    intentSummary: prompt,
    source: 'context',
    projectId: project?.id ?? null,
    templateId: tpl?.id || null,
    prompt,
    layout: 'two-column',
    primaryBlocks,
    secondaryBlocks,
    primaryAction:
      kind === 'draft'
        ? { kind: 'generateDeliverable', label: '✦ 直接生成并打开工作室 →' }
        : { kind: 'saveAnalysisCard', label: '沉淀结论为知识卡片' }
  }
}

export async function buildDynamicCanvas(
  repos: Repositories,
  gateway: ModelGateway | null,
  input: BuildCanvasInput
): Promise<DynamicCanvasSpec> {
  const fallback = buildContextualFallbackCanvas(repos, input)
  if (input.useLlm === false || !gateway) {
    return fallback
  }

  const project = fallback.projectId ? repos.projects.getProject(fallback.projectId) : null
  const templates = repos.templates.listTemplates()
  const projectCards = project
    ? repos.kb.listCards({ projectId: project.id, status: 'active' })
    : repos.kb.listCards({ status: 'active' })
  const pendingCards = projectCards.filter((c) => c.cardType === '待确认项')
  const conflicts = repos.kb
    .listConflicts('open')
    .filter((cf) => !project || cf.projectId === project.id)
  const tasks = repos.plan.listTasks(project ? { projectId: project.id } : undefined)
  const deliverables = repos.deliverables.listDeliverables(
    project ? { projectId: project.id } : undefined
  )
  const sources = repos.kb.listSources().filter((s) => !project || s.projectId === project.id)

  const validCardIds = new Set(projectCards.map((c) => c.id))
  const validDelivIds = new Set(deliverables.map((d) => d.id))
  const validSourceIds = new Set(sources.map((s) => s.id))
  const validTplIds = new Set(templates.map((t) => t.id))

  const contextPayload = [
    `用户指令：${input.prompt}`,
    `当前页面：${input.activePage || 'unknown'}${input.kbTab ? ` / ${input.kbTab}` : ''}`,
    project
      ? `当前项目：${project.name}（id=${project.id}，工作线=${project.line}，状态=${project.profile.status || '进行中'}）`
      : '当前项目：无',
    `可用模板清单：${templates
      .slice(0, 12)
      .map((t) => `${t.id}:${t.name}(${t.mode})`)
      .join('，')}`,
    pendingCards.length > 0
      ? `真实待确认项卡片：\n${pendingCards
          .slice(0, 6)
          .map((c) => `- [id=${c.id}] ${c.title}：${c.content.slice(0, 90)}`)
          .join('\n')}`
      : '待确认项卡片：0 条',
    conflicts.length > 0
      ? `真实口径冲突：\n${conflicts
          .slice(0, 4)
          .map(
            (cf) =>
              `- ${cf.businessObject} | 旧版：${cf.oldCard?.content.slice(0, 50)} | 新版：${cf.newCard?.content.slice(0, 50)}`
          )
          .join('\n')}`
      : '口径冲突：0 处',
    projectCards.length > 0
      ? `近期活跃知识卡片：\n${projectCards
          .slice(0, 8)
          .map((c) => `- [id=${c.id}][${c.cardType}] ${c.title}：${c.content.slice(0, 75)}`)
          .join('\n')}`
      : '活跃知识卡片：0 张',
    deliverables.length > 0
      ? `已有交付物：${deliverables
          .slice(0, 5)
          .map((d) => `[id=${d.id}]《${d.title}》(${d.mode},${d.status})`)
          .join('；')}`
      : '已有交付物：0 份',
    tasks.length > 0
      ? `计划任务：${tasks
          .slice(0, 5)
          .map((t) => `${t.name}(${t.status},${t.pct}%)`)
          .join('；')}`
      : '',
    (input.recentActions || []).length > 0
      ? `前置操作轨迹：${(input.recentActions || [])
          .slice(-6)
          .map((a) => a.action)
          .join(' → ')}`
      : ''
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 16_000)
    const llmRes = await gateway.completeText({
      taskType: 'qa',
      jsonMode: true,
      maxTokens: 1600,
      temperature: 0.3,
      signal: controller.signal,
      messages: [
        {
          role: 'system',
          content: `你是知序工作台的 Generative UI 动态画布编排智能体。请根据用户指令、当前页面、前置操作以及上面的真实项目数据，动态组装一份专属交互页面（Canvas Spec JSON）。

你只能使用以下 6 种积木块（放进 primaryBlocks 左侧主区 与 secondaryBlocks 右侧辅区）：
1. metrics: { "type": "metrics", "title": "...", "items": [{ "label": "...", "value": "...", "tone": "brand|green|amber|red|neutral", "sub": "..." }] }
2. summary: { "type": "summary", "title": "...", "body": "...", "tone": "blue|green|amber|neutral", "bullets": ["..."] }
3. clarify: { "type": "clarify", "title": "...", "questions": [{ "id": "q1", "question": "结合真实冲突/待确认项提出具体决策题", "options": ["选项A","选项B"], "selectedIndex": 0, "reason": "..." }] }
4. outline: { "type": "outline", "title": "...", "templateId": "必须来自可用模板清单id", "deliverableTitle": "...", "sections": [{ "title": "...", "guide": "...", "checked": true }] }
5. comparison: { "type": "comparison", "title": "...", "columns": ["..."], "rows": [["..."]], "recommendation": "..." }
6. actionList: { "type": "actionList", "title": "...", "items": [{ "id": "a1", "title": "...", "detail": "...", "badge": "...", "tone": "amber|red|blue|green", "actionKind": "confirmCard|toTodo|openStudio|curateSource", "targetId": "真实id或留空" }] }

严格规则：
- 必须紧扣上面提供的真实项目名、真实待确认项、真实冲突或交付物来拼装，禁止编造不存在的文件名或数据！
- 若是起草/写文档意图（canvasKind="draft"），primaryBlocks 放 summary + clarify（针对当前真实痛点问 2-3 个决策题），secondaryBlocks 放 outline（裁剪后的章节大纲），primaryAction.kind 设为 "generateDeliverable"。
- 若是盘点/风险/待确认项意图（canvasKind="review"），primaryBlocks 放 metrics + actionList（actionKind="confirmCard" 时 targetId 填上面真实待确认项卡片 id），primaryAction.kind 设为 "saveAnalysisCard"。
- 若是对比/选型/差异意图（canvasKind="compare"），primaryBlocks 放 comparison + summary，primaryAction.kind 设为 "saveAnalysisCard"。
- 仅输出严格 JSON 对象，不要 Markdown 代码块或任何多余文字：
{
  "canvasKind": "draft|analysis|compare|review|ppt",
  "title": "...",
  "subtitle": "...",
  "intentSummary": "...",
  "layout": "two-column|single-column",
  "templateId": "模板id或null",
  "primaryBlocks": [...],
  "secondaryBlocks": [...],
  "primaryAction": { "kind": "generateDeliverable|convertPpt|saveAnalysisCard|createTodos", "label": "..." }
}`
        },
        {
          role: 'user',
          content: contextPayload
        }
      ]
    })
    clearTimeout(timer)

    const match = llmRes.text.match(/\{[\s\S]*\}/)
    if (match) {
      const parsed = LlmCanvasOutputSchema.safeParse(JSON.parse(match[0]))
      if (parsed.success && parsed.data.primaryBlocks.length > 0) {
        const d = parsed.data
        const resolvedTplId =
          d.templateId && validTplIds.has(d.templateId) ? d.templateId : fallback.templateId

        const sanitizeBlock = (blk: (typeof d.primaryBlocks)[number]): CanvasBlock => {
          if (blk.type === 'clarify') {
            return {
              ...blk,
              questions: blk.questions.map((q, i) => ({
                id: q.id || `q_${i}`,
                question: q.question,
                options: q.options,
                selectedIndex: Math.min(q.selectedIndex, q.options.length - 1),
                reason: q.reason
              }))
            }
          }
          if (blk.type === 'outline') {
            const oTplId =
              blk.templateId && validTplIds.has(blk.templateId)
                ? blk.templateId
                : resolvedTplId || 'spec'
            return {
              type: 'outline',
              title: blk.title,
              templateId: oTplId,
              deliverableTitle:
                blk.deliverableTitle ||
                (project ? `${project.name} · ${d.title}` : d.title),
              sections: blk.sections
            }
          }
          if (blk.type === 'actionList') {
            return {
              type: 'actionList',
              title: blk.title,
              items: blk.items.map((it, i) => {
                let actionKind = it.actionKind
                let targetId = it.targetId
                if (actionKind === 'confirmCard' && (!targetId || !validCardIds.has(targetId))) {
                  actionKind = 'toTodo'
                  targetId = undefined
                } else if (actionKind === 'openStudio' && (!targetId || !validDelivIds.has(targetId))) {
                  actionKind = 'toTodo'
                  targetId = undefined
                } else if (
                  actionKind === 'curateSource' &&
                  (!targetId || !validSourceIds.has(targetId))
                ) {
                  actionKind = 'toTodo'
                  targetId = undefined
                }
                return {
                  id: it.id || `act_${i}`,
                  title: it.title,
                  detail: it.detail,
                  badge: it.badge,
                  tone: it.tone,
                  actionKind,
                  targetId,
                  dueDate: it.dueDate
                }
              })
            }
          }
          return blk
        }

        const primaryBlocks = d.primaryBlocks.map(sanitizeBlock)
        const secondaryBlocks = d.secondaryBlocks.map(sanitizeBlock)

        // Always append real SQLite evidence block to secondary column if relevant cards exist
        const fallbackEvidence = fallback.secondaryBlocks.find((b) => b.type === 'evidence')
        if (fallbackEvidence && !secondaryBlocks.some((b) => b.type === 'evidence')) {
          secondaryBlocks.push(fallbackEvidence)
        }

        return {
          id: `cvs_${Date.now()}`,
          canvasKind: d.canvasKind,
          title: d.title,
          subtitle: d.subtitle,
          intentSummary: d.intentSummary || input.prompt,
          source: 'llm',
          projectId: fallback.projectId,
          templateId: resolvedTplId,
          prompt: input.prompt,
          layout: secondaryBlocks.length > 0 ? d.layout : 'single-column',
          primaryBlocks,
          secondaryBlocks,
          primaryAction: d.primaryAction || fallback.primaryAction
        }
      }
    }
  } catch {
    // Graceful fallback to real-data context canvas
  }

  return fallback
}

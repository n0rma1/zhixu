import { z } from 'zod'
import type { KnowledgeCard, KnowledgeCardType } from '../../shared/types/domain'
import type { Repositories } from '../db/seed'
import type { ModelGateway } from '../models/gateway'

export interface BatchOpResult {
  handled: boolean
  content: string
  providerName: string
  usedLlm: boolean
  affectedCount: number
}

const FilterPredicateSchema = z.object({
  field: z.enum([
    'title',
    'content',
    'originLabel',
    'versionLabel',
    'cardType',
    'tier',
    'confidence',
    'isGarbled',
    'priority',
    'status',
    'role',
    'done',
    'anyText'
  ]),
  op: z.enum(['eq', 'neq', 'contains', 'not_contains', 'gte', 'lte']),
  value: z.union([z.string(), z.number(), z.boolean()])
})

type FilterPredicate = z.infer<typeof FilterPredicateSchema>

const BatchPlanSchema = z.object({
  action: z.enum([
    'none',
    'reject_queue',
    'approve_queue',
    'archive_cards',
    'cards_to_todos',
    'confirm_cards',
    'update_cards_type',
    'create_todos',
    'complete_todos',
    'resolve_conflicts'
  ]),
  summary: z.string().default(''),
  scopeProjectOnly: z.boolean().optional(),
  filters: z.array(FilterPredicateSchema).default([]),
  targetIds: z.array(z.string()).optional(),
  targetCardType: z
    .enum([
      '业务规则',
      '功能能力',
      '接口与数据',
      '关键决策',
      '案例经验',
      '待确认项',
      '术语与口径',
      '项目状态'
    ])
    .optional(),
  resolutionText: z.string().optional(),
  conflictMode: z.enum(['replace', 'coexist', 'todo']).optional(),
  todoTitles: z.array(z.string()).max(20).optional()
})

type BatchPlan = z.infer<typeof BatchPlanSchema>

const BATCH_TRIGGER_RE =
  /(清空|批量|一键|统一|全部|所有|除了|不是|非.*的).*(归档|清理|清空|删除|移除|驳回|采纳|通过|入库|转.*待办|确认|改为|改成|标记|完成|勾销|解决|替代|创建|新建)|(帮我|请)?(把|将)?.*(归档|清理|清空|驳回|采纳|删除|勾销|转.*待办|批量确认|批量改)/i

export function looksLikeBatchInstruction(question: string): boolean {
  const q = question.trim()
  // Exclude pure questions that only ask about concepts
  if (/^(什么是|为什么|怎么理解|解释一下|介绍一下)/.test(q)) return false
  return BATCH_TRIGGER_RE.test(q)
}

function hasGarbledText(text: string): boolean {
  if (text.includes('\uFFFD')) return true
  const weird = (text.match(/[ÃÂÐÑØÞßà-ÿ]{2,}|[\u0080-\u009F]/g) || []).length
  return weird >= 2
}

function evaluatePredicateOnCard(c: KnowledgeCard, pred: FilterPredicate): boolean {
  const anyText = `${c.title} ${c.content} ${c.originLabel} ${c.versionLabel} ${c.cardType}`.toLowerCase()

  if (pred.field === 'isGarbled') {
    const garbled = hasGarbledText(`${c.title} ${c.content}`)
    const want = Boolean(pred.value)
    return pred.op === 'neq' ? garbled !== want : garbled === want
  }
  if (pred.field === 'confidence') {
    const target = Number(pred.value)
    if (Number.isNaN(target)) return true
    if (pred.op === 'gte') return c.confidence >= target
    if (pred.op === 'lte') return c.confidence <= target
    if (pred.op === 'neq') return c.confidence !== target
    return c.confidence === target
  }

  let rawVal = anyText
  if (pred.field === 'title') rawVal = c.title
  else if (pred.field === 'content') rawVal = c.content
  else if (pred.field === 'originLabel') rawVal = c.originLabel
  else if (pred.field === 'versionLabel') rawVal = c.versionLabel
  else if (pred.field === 'cardType') rawVal = c.cardType
  else if (pred.field === 'tier') rawVal = c.tier

  const left = rawVal.trim().toLowerCase()
  const right = String(pred.value).trim().toLowerCase()

  switch (pred.op) {
    case 'eq':
      return left === right
    case 'neq':
      return left !== right
    case 'contains':
      return left.includes(right)
    case 'not_contains':
      return !left.includes(right)
    default:
      return true
  }
}

function matchesAllPredicatesOnCard(c: KnowledgeCard, filters: FilterPredicate[]): boolean {
  return filters.every((f) => evaluatePredicateOnCard(c, f))
}

function formatFilterDesc(filters: FilterPredicate[]): string {
  if (filters.length === 0) return '全部匹配项'
  const fieldLabel: Record<string, string> = {
    title: '标题',
    content: '正文',
    originLabel: '出处',
    versionLabel: '版本/来源标记',
    cardType: '卡片类型',
    tier: '知识层级',
    confidence: '置信度',
    isGarbled: '含乱码',
    anyText: '全文/标签'
  }
  const opLabel: Record<string, string> = {
    eq: '等于',
    neq: '不等于',
    contains: '包含',
    not_contains: '不包含',
    gte: '≥',
    lte: '≤'
  }
  return filters
    .map((f) => `${fieldLabel[f.field] || f.field} ${opLabel[f.op] || f.op} 「${String(f.value)}」`)
    .join(' 且 ')
}

function countBy<T>(items: T[], getKey: (x: T) => string): string {
  const map = new Map<string, number>()
  for (const it of items) {
    const k = getKey(it) || '(空)'
    map.set(k, (map.get(k) || 0) + 1)
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([k, v]) => `${k}(${v})`)
    .join('、')
}

function heuristicParseBatchPlan(question: string): BatchPlan | null {
  const q = question.trim()

  // Extract negation phrase like "不是XXX的" / "非XXX的" / "除了XXX以外" / "不含XXX"
  const negMatch = q.match(
    /(?:不是|非|不含|不包含|除去|除了)[「《"']?([^「」《》"'，。,\s]{2,20}?)(?:以外|之外|的|都|全部|卡片|项)?(?:都|全部|批量|进行)?(?:归档|清理|删除|移除|驳回|转|确认)/
  )
  const negPhrase = negMatch?.[1]?.replace(/(的|卡片|项|之外|以外)$/, '').trim()

  // 1. Clear / reject queue
  if (/(清空|清理|驳回|删除|移除).*(队列|提炼队列|待复核)/.test(q) || /队列.*(清空|全部驳回|清理)/.test(q)) {
    const filters: FilterPredicate[] = []
    if (/乱码/.test(q)) filters.push({ field: 'isGarbled', op: 'eq', value: true })
    const extMatch = q.match(/\b(csv|xlsx|txt|log|json)\b/i)
    if (extMatch) filters.push({ field: 'originLabel', op: 'contains', value: `.${extMatch[1].toLowerCase()}` })
    const maxConfMatch = q.match(/(?:置信度|低于|小于)\s*(\d{1,3})/)
    if (maxConfMatch) filters.push({ field: 'confidence', op: 'lte', value: Number(maxConfMatch[1]) })
    if (negPhrase) filters.push({ field: 'anyText', op: 'not_contains', value: negPhrase })
    return { action: 'reject_queue', summary: '批量驳回/清空提炼队列', filters }
  }

  // 2. Approve queue
  if (/(采纳|通过|入库).*(队列|提炼队列|候选|卡片)/.test(q) && /(批量|全部|所有|置信度|队列)/.test(q)) {
    const filters: FilterPredicate[] = []
    const minConfMatch = q.match(/(?:置信度|高于|大于|超过|>=|≥)\s*(\d{1,3})/)
    if (minConfMatch) filters.push({ field: 'confidence', op: 'gte', value: Number(minConfMatch[1]) })
    if (negPhrase) filters.push({ field: 'anyText', op: 'not_contains', value: negPhrase })
    return { action: 'approve_queue', summary: '批量采纳提炼队列卡片', filters }
  }

  // 3. Archive cards (supports negation like "把所有不是冲突裁决生效的都归档"!)
  if (/(归档|清理|删除|移除)/.test(q)) {
    const filters: FilterPredicate[] = []
    if (negPhrase) {
      filters.push({ field: 'anyText', op: 'not_contains', value: negPhrase })
    }
    if (/乱码/.test(q)) {
      filters.push({ field: 'isGarbled', op: 'eq', value: true })
    }
    const extMatch = q.match(/\b(csv|xlsx|txt|log)\b/i)
    if (extMatch) {
      filters.push({ field: 'originLabel', op: 'contains', value: `.${extMatch[1].toLowerCase()}` })
    }
    const posKw = q.match(/(?:关于|包含|带有|含|涉及)[「《"']?([^「」《》"'，。,\s]{2,16})[」》"']?/)
    if (posKw && !negPhrase) {
      filters.push({ field: 'anyText', op: 'contains', value: posKw[1] })
    }
    const cardTypeMatch = q.match(
      /(待确认项|业务规则|功能能力|接口与数据|关键决策|案例经验|术语与口径|项目状态)/
    )
    if (cardTypeMatch && !negPhrase) {
      filters.push({ field: 'cardType', op: 'eq', value: cardTypeMatch[1] })
    }
    if (filters.length > 0 || /(全部|所有).*(卡片|知识)/.test(q)) {
      return { action: 'archive_cards', summary: '按条件批量归档知识卡片', filters }
    }
  }

  // 4. Convert cards to todos
  if (/(转成|转为|生成|转).*待办/.test(q)) {
    const filters: FilterPredicate[] = []
    if (/待确认/.test(q)) filters.push({ field: 'cardType', op: 'eq', value: '待确认项' })
    if (negPhrase) filters.push({ field: 'anyText', op: 'not_contains', value: negPhrase })
    return { action: 'cards_to_todos', summary: '批量转为项目待办', filters }
  }

  // 5. Batch confirm cards
  if (/(确认|定稿)/.test(q) && /(批量|全部|所有|待确认)/.test(q)) {
    const filters: FilterPredicate[] = []
    if (/待确认/.test(q)) filters.push({ field: 'cardType', op: 'eq', value: '待确认项' })
    if (negPhrase) filters.push({ field: 'anyText', op: 'not_contains', value: negPhrase })
    return {
      action: 'confirm_cards',
      summary: '批量确认知识卡片',
      filters,
      targetCardType: '关键决策'
    }
  }

  // 6. Batch resolve conflicts
  if (/(解决|处理|裁决|替代|并存).*(冲突)/.test(q)) {
    const mode = /并存/.test(q) ? 'coexist' : /待办/.test(q) ? 'todo' : 'replace'
    return { action: 'resolve_conflicts', summary: '批量裁决冲突', filters: [], conflictMode: mode }
  }

  // 7. Complete todos
  if (/(完成|勾销|标记完成|关闭).*(待办)/.test(q)) {
    return { action: 'complete_todos', summary: '批量标记待办已完成', filters: [] }
  }

  return null
}

export async function tryExecuteBatchInstruction(
  repos: Repositories,
  gateway: ModelGateway | null,
  input: {
    question: string
    projectId?: string | null
    activePage?: string
    kbTab?: string
    useLlm?: boolean
  }
): Promise<BatchOpResult | null> {
  if (!looksLikeBatchInstruction(input.question)) return null

  // Never let the fallback "replace" strategy handle an integration or keep-old request.
  if (/冲突/.test(input.question) && /整合|合并|保留旧|沿用旧/.test(input.question)) {
    return {
      handled: true,
      providerName: '本地规则引擎',
      usedLlm: false,
      affectedCount: 0,
      content: '请在「知识与配置 → 知识冲突裁决」逐条选择保留旧版或 AI 整合，核对后生效。'
    }
  }

  const queue = repos.kb.listQueue()
  const projectCards = input.projectId
    ? repos.kb.listCards({ projectId: input.projectId, status: 'active' })
    : []
  const globalActiveCards = repos.kb.listCards({ status: 'active' })
  // If user is inside a specific project page or has active project cards, prioritize those
  const defaultCardPool =
    (input.activePage === 'project' || input.projectId) && projectCards.length > 0
      ? projectCards
      : globalActiveCards
  const conflicts = repos.kb.listConflicts('open')
  const openTodos = repos.plan.listTodos({ projectId: input.projectId || undefined, done: false })

  let plan: BatchPlan | null = null
  let usedLlm = false
  let providerName = repos.settings.getDefaultProvider()?.name || '本地规则引擎'

  if (input.useLlm !== false && gateway) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 50_000)

      const versionStats = countBy(defaultCardPool, (c) => c.versionLabel)
      const typeStats = countBy(defaultCardPool, (c) => c.cardType)
      const tierStats = countBy(defaultCardPool, (c) => c.tier)
      const sampleCards = defaultCardPool
        .slice(0, 10)
        .map(
          (c) =>
            `- id=${c.id} | type=${c.cardType} | versionLabel=${c.versionLabel} | origin=${c.originLabel.slice(0, 32)} | title=${c.title.slice(0, 28)}`
        )
        .join('\n')

      const res = await gateway.completeText({
        taskType: 'qa',
        jsonMode: true,
        maxTokens: 650,
        temperature: 0.1,
        signal: controller.signal,
        messages: [
          {
            role: 'system',
            content: `你是知序桌面工作台的页面批量操作执行器。请把用户的自然语言页面操作指令编译成精确的 JSON 筛选与执行计划（禁止输出 Markdown 代码块或额外解释）。

支持的 action：
- "archive_cards": 批量归档活跃知识卡片
- "confirm_cards": 批量确认活跃卡片并归类为 targetCardType（"关键决策"|"业务规则"|"功能能力"|"接口与数据"|"术语与口径"|"项目状态"）
- "update_cards_type": 批量修改匹配卡片的类型为 targetCardType
- "cards_to_todos": 把匹配的知识卡片批量转为项目待办
- "reject_queue": 批量驳回/清空 AI 提炼队列
- "approve_queue": 批量采纳 AI 提炼队列
- "create_todos": 按 todoTitles 批量新建多条待办
- "complete_todos": 批量勾销未完成待办
- "resolve_conflicts": 批量裁决未处理知识冲突（conflictMode: "replace"|"coexist"|"todo"）
- "none": 仅当指令明确不是页面批量操作时填 "none"

核心筛选谓词 filters（数组，每项 AND 逻辑组合）：
每项格式：{ "field": "...", "op": "eq|neq|contains|not_contains|gte|lte", "value": "..." }
可用 field：
- "versionLabel": 版本/来源标签（例如 "冲突裁决生效"、"自动采纳"、"已确认 · 2026-12-30"、"V1.0"）
- "cardType": 卡片类型（"业务规则"|"功能能力"|"接口与数据"|"关键决策"|"案例经验"|"待确认项"|"术语与口径"|"项目状态"）
- "originLabel": 来源文件/出处（如 ".xlsx"、".csv"、"0424运行记录"）
- "title": 标题
- "content": 正文
- "tier": "project"|"product"|"personal"
- "confidence": 置信度数字（0-100）
- "isGarbled": true/false（是否含乱码）
- "anyText": 同时匹配 标题+正文+出处+versionLabel+cardType

极其重要：
1. 注意区分肯定与否定！当用户说「不是 XXX」「非 XXX」「除了 XXX 以外」「不含 XXX」时，务必使用 op="not_contains" 或 op="neq"！
2. 注意用户提到的标签可能位于 versionLabel（比如「冲突裁决生效」就在 versionLabel 里！），优先精确匹配下面统计中真实存在的字段与取值！

输出严格 JSON：
{
  "action": "...",
  "summary": "一句话描述操作",
  "scopeProjectOnly": true,
  "filters": [{ "field": "versionLabel", "op": "not_contains", "value": "冲突裁决生效" }],
  "targetCardType": "关键决策",
  "resolutionText": "",
  "conflictMode": "replace",
  "todoTitles": []
}`
          },
          {
            role: 'user',
            content: `当前所在页面：${input.activePage || 'unknown'}${input.kbTab ? ` / ${input.kbTab}` : ''}
当前项目内活跃卡片：${projectCards.length} 张；全部活跃卡片：${globalActiveCards.length} 张
当前列表 versionLabel 分布：${versionStats || '无'}
当前列表 cardType 分布：${typeStats || '无'}
当前列表 tier 分布：${tierStats || '无'}
当前列表样本：
${sampleCards || '(空)'}
提炼队列：${queue.length} 条；未处理冲突：${conflicts.length} 处；未完成待办：${openTodos.length} 条

用户指令：${input.question}`
          }
        ]
      })
      clearTimeout(timer)
      providerName = res.providerName
      const match = res.text.match(/\{[\s\S]*\}/)
      if (match) {
        const parsed = BatchPlanSchema.safeParse(JSON.parse(match[0]))
        if (parsed.success) {
          plan = parsed.data
          usedLlm = true
        }
      }
    } catch {
      // Fall back to deterministic parser below
    }
  }

  if (!plan) {
    plan = heuristicParseBatchPlan(input.question)
  }
  if (!plan || plan.action === 'none') {
    return null
  }

  const header = `[[LLM_NON_AGENT:batch:${usedLlm ? providerName : `${providerName}（离线降级解析）`}]]\n`
  const cardPool =
    plan.scopeProjectOnly === false
      ? globalActiveCards
      : defaultCardPool

  const selectFromCards = (pool: KnowledgeCard[]) => {
    if (plan!.targetIds && plan!.targetIds.length > 0) {
      const idSet = new Set(plan!.targetIds)
      const byId = pool.filter((c) => idSet.has(c.id))
      if (byId.length > 0) return byId
    }
    return pool.filter((c) => matchesAllPredicatesOnCard(c, plan!.filters))
  }

  const filterDesc = formatFilterDesc(plan.filters)

  switch (plan.action) {
    case 'reject_queue': {
      const targets = selectFromCards(queue)
      const count =
        targets.length === queue.length
          ? repos.kb.batchRejectQueue()
          : targets.length > 0
            ? repos.kb.batchRejectQueue(targets.map((x) => x.id))
            : 0
      repos.settings.logAudit('llm:batch_reject_queue', 'knowledge_card', null, {
        count,
        filterDesc
      })
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: count,
        content:
          header +
          `筛选条件：${filterDesc}\n` +
          (count > 0
            ? `已完成批量清理：共驳回清除 **${count}** 条 AI 提炼队列候选卡片（剩余 ${Math.max(0, queue.length - count)} 条）。`
            : `当前 AI 提炼队列中没有匹配该条件的候选卡片（队列共 ${queue.length} 条）。`)
      }
    }

    case 'approve_queue': {
      const targets = selectFromCards(queue)
      const count =
        targets.length === queue.length
          ? repos.kb.batchApproveQueue()
          : targets.length > 0
            ? repos.kb.batchApproveQueue(targets.map((x) => x.id))
            : 0
      repos.settings.logAudit('llm:batch_approve_queue', 'knowledge_card', null, {
        count,
        filterDesc
      })
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: count,
        content:
          header +
          `筛选条件：${filterDesc}\n` +
          (count > 0
            ? `已完成批量采纳：共将 **${count}** 张候选卡片采纳入可引用知识库。`
            : `当前队列中没有符合条件的待采纳卡片（队列共 ${queue.length} 条）。`)
      }
    }

    case 'archive_cards': {
      const targets = selectFromCards(cardPool)
      const dateStr = new Date().toISOString().slice(0, 10)
      for (const c of targets) {
        repos.kb.updateCard(c.id, {
          status: 'archived',
          versionLabel: `已归档 · ${dateStr}`
        })
      }
      repos.settings.logAudit('llm:batch_archive_cards', 'knowledge_card', null, {
        count: targets.length,
        filterDesc
      })
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: targets.length,
        content:
          header +
          `筛选条件：${filterDesc}（匹配 ${targets.length} / ${cardPool.length} 张）\n` +
          (targets.length > 0
            ? `已完成批量归档：共归档 **${targets.length}** 张知识卡片，保留其余 **${cardPool.length - targets.length}** 张（历史交付物引用快照不受影响）。\n` +
              targets
                .slice(0, 5)
                .map((c) => `- ${c.title}（${c.versionLabel} · ${c.originLabel}）`)
                .join('\n') +
              (targets.length > 5 ? `\n- …等其余 ${targets.length - 5} 张卡片` : '')
            : `当前列表（共 ${cardPool.length} 张）中未找到匹配该条件的卡片。`)
      }
    }

    case 'cards_to_todos': {
      const targets = selectFromCards(cardPool)
      const dueDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)
      for (const c of targets) {
        repos.plan.createTodo({
          projectId: c.projectId || input.projectId || null,
          title: `确认知识项：${c.title}`,
          dueDate,
          sourceType: 'qa',
          refType: null,
          refId: c.id
        })
      }
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: targets.length,
        content:
          header +
          `筛选条件：${filterDesc}\n` +
          (targets.length > 0
            ? `已完成批量转待办：共将 **${targets.length}** 张知识卡片转为跟进待办：\n` +
              targets
                .slice(0, 6)
                .map((c) => `- 确认知识项：${c.title}`)
                .join('\n')
            : '未找到可转为待办的匹配知识卡片。')
      }
    }

    case 'confirm_cards':
    case 'update_cards_type': {
      const targets = selectFromCards(cardPool)
      const dateStr = new Date().toISOString().slice(0, 10)
      const targetType: KnowledgeCardType = plan.targetCardType || '关键决策'
      const resText = (plan.resolutionText || '').trim()
      for (const c of targets) {
        const nextContent =
          plan.action === 'confirm_cards' && resText
            ? `${c.content}\n\n【确认结论 · ${dateStr}】${resText}`
            : c.content
        repos.kb.updateCard(c.id, {
          cardType: targetType,
          content: nextContent,
          versionLabel: plan.action === 'confirm_cards' ? `已确认 · ${dateStr}` : c.versionLabel,
          status: 'active'
        })
      }
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: targets.length,
        content:
          header +
          `筛选条件：${filterDesc}\n` +
          (targets.length > 0
            ? `已完成批量${plan.action === 'confirm_cards' ? '确认' : '归类修改'}：共更新 **${targets.length}** 张卡片为「${targetType}」。`
            : '未找到匹配的卡片。')
      }
    }

    case 'create_todos': {
      const titles = (plan.todoTitles || []).map((t) => t.trim()).filter(Boolean)
      const dueDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)
      for (const title of titles) {
        repos.plan.createTodo({
          projectId: input.projectId || null,
          title,
          dueDate,
          sourceType: 'manual'
        })
      }
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: titles.length,
        content:
          header +
          (titles.length > 0
            ? `已批量创建 **${titles.length}** 条待办事项：\n` + titles.map((t) => `- ${t}`).join('\n')
            : '未能从指令中提取出待创建的待办条目，请直接列出具体事项名称。')
      }
    }

    case 'complete_todos': {
      const kwPred = plan.filters.find((f) => f.field === 'title' || f.field === 'anyText')
      const targets = openTodos.filter((t) => {
        if (!kwPred) return true
        const kw = String(kwPred.value).toLowerCase()
        return kwPred.op === 'not_contains'
          ? !t.title.toLowerCase().includes(kw)
          : t.title.toLowerCase().includes(kw)
      })
      for (const t of targets) {
        repos.plan.toggleTodo(t.id)
      }
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: targets.length,
        content:
          header +
          (targets.length > 0
            ? `已完成批量勾销：共将 **${targets.length}** 条待办标记为已完成。`
            : '当前没有匹配条件的未完成待办。')
      }
    }

    case 'resolve_conflicts': {
      const mode = plan.conflictMode || 'replace'
      for (const cf of conflicts) {
        repos.kb.resolveConflict(cf.id, mode, '由 AI 命令栏批量指令处理')
        if (mode === 'todo') {
          repos.plan.createTodo({
            projectId: cf.projectId,
            title: `跟进知识冲突：${cf.businessObject}`,
            dueDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
            sourceType: 'conflict',
            refType: 'conflict',
            refId: cf.id
          })
        }
      }
      return {
        handled: true,
        providerName,
        usedLlm,
        affectedCount: conflicts.length,
        content:
          header +
          (conflicts.length > 0
            ? `已完成批量冲突裁决：共处理 **${conflicts.length}** 处知识版本冲突（策略：${
                mode === 'replace' ? '新版替代旧版' : mode === 'coexist' ? '并存保留' : '转为待办'
              }）。`
            : '当前没有未处理的知识版本冲突。')
      }
    }
  }
}

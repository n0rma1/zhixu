import { knowledgeKey } from './knowledge-comparison'
import type { KnowledgeCard, Project } from './types/domain'

export interface Placement {
  path: string
  stage: string
  tags: string[]
  summary: string
  method: 'local' | 'ai' | 'manual'
  favorite: boolean
  related?: string[]
  reason?: string
}

export interface Library {
  byId: Record<string, Placement>
  folders: { scope: string; path: string }[]
  history: Record<string, KnowledgeCard[]>
  sources?: Record<string, { id: string; path: string; anchor: string }[]>
}

export interface Proposal extends Placement {
  id: string
  title: string
  revision: string
  related: string[]
  reason: string
}

export interface Composition {
  ids: string[]
  kind: 'merge' | 'product' | 'overview' | 'compare'
  title: string
  content: string
  revision: string
  local: boolean
}

export function scopeOf(c: KnowledgeCard) {
  if (c.tier === 'personal') return 'personal'
  return c.tier === 'product' ? 'product:' + c.productId : 'project:' + c.projectId
}

export function shortTitle(card: KnowledgeCard) {
  return card.title.replace(/\s*·\s*核心知识归纳$/, '')
}

export function normalizePath(value: string) {
  return value.split(/[／/]/).map((s) => s.trim()).filter(Boolean).join('/')
}

// Prefer explicit subjects in the title over incidental mentions in a long summary.
const topics: [RegExp, string][] = [
  [/设计系统|界面规范|交互规范|设计规范/, '产品设计/界面与交互'],
  [/智能体|ai问答|oneboard|智能问答|主动推荐/i, '智能应用/智能体与问答'],
  [/库存仿真|库存模拟/, '库存策略与仿真/库存仿真'],
  [/预测算法|算法特征|shap|特征工程/i, '需求预测/算法与特征'],
  [/需求提报|需求计划|净需求|需求推演/, '需求计划/提报与推演'],
  [/项目投入|投入概况|评审决策表/, '商务与计划/工作量与报价'],
  [/调拨.*(算法输入|字段|明细表)|allocation_substitute/i, '分货与调拨/算法数据'],
  [/调拨.*(试运行|上线|复核)/, '分货与调拨/试运行复核'],
  [/调拨.*(调整|清零|剔除)/, '分货与调拨/人工调整'],
  [/补货建议.*(人工|调整|采纳|免补)|补库.*免补/, '补货计划/人工调整'],
  [/补货建议.*计算/, '补货计划/计算与执行'],
  [/库存策略|安全库存|库存上下限/, '库存策略与仿真/库存策略'],
  [/库存查询|库存快照|分析.库存|库存分析/, '库存策略与仿真/库存分析'],
  [/上线切换|上线准备/, '项目实施/上线切换'],
  [/调拨|分货|缺货分配|分配关系|多基地平衡|allocation/i, '分货与调拨/分配与平衡'],
  [/补货网络|补货线路|供应网络/, '补货计划/网络与线路'],
  [/采购订单接口|数据接口|接口文档|api\b|集成/i, '数据与集成/接口'],
  [/补货|补库|免补/, '补货计划/计算与执行'],
  [/预测|forecast/i, '需求预测/预测流程'],
  [/订单|创单/, '数据与集成/订单'],
  [/主数据|数据清单|导入模板|字段|basic_city|取数|数据流程/, '数据与集成/基础数据'],
  [/招标|投标|标书|竞品/, '售前方案/投标与竞争'],
  [/报价|估算|工作量|投入|预算/, '商务与计划/工作量与报价'],
  [/调研|访谈|商机/, '需求分析/调研与访谈'],
  [/验收|测试|uat|验证/i, '项目实施/测试与验收'],
  [/会议|纪要|周报|沟通|汇报/, '项目管理/沟通与决策'],
  [/操作手册|培训/, '项目实施/培训与操作'],
  [/详细设计|技术设计|架构|蓝图|产品设计|总体设计/, '产品设计/架构与方案'],
  [/复盘|经验|避坑|排查/, '实践经验/问题与复盘'],
  [/写作|习惯|文档规范/, '个人方法/写作习惯']
]
const phases: [RegExp, string][] = [
  [/运维|生产环境/, '运维与复盘'], [/验收|签字/, '验收交付'], [/上线|试运行/, '上线与试运行'],
  [/uat|测试|验证/i, '测试与 UAT'], [/联调|研发|编码/, '开发与联调'],
  [/招标|投标|标书/, '招投标'], [/报价|估算|投入/, '工作量与报价'],
  [/调研|访谈|商机/, '调研与访谈'], [/蓝图|方案汇报/, '蓝图与方案'],
  [/详细设计|技术设计|prd|需求设计|原型/i, '需求与设计'], [/计划|立项/, '立项与计划'],
  [/复盘|回顾/, '运维与复盘']
]

export function inferPlacement(card: KnowledgeCard, file = '', project?: Project, paths: string[] = []): Placement {
  const title = shortTitle(card)
  const origin = file || card.originLabel
  const context = [title, origin, card.content.slice(0, 600)]
  const match = (rules: [RegExp, string][], fields: string[]) => {
    for (const field of fields) {
      const found = rules.find(([re]) => re.test(field))
      if (found) return found[1]
    }
  }
  const tags = new Set<string>()
  const implementation = origin.match(/项目实施[\\/]\s*\d*\s*([^\\/]+)/)
  if (card.tier === 'product' && implementation) {
    tags.add('实施案例')
    tags.add(implementation[1].trim())
  }
  if (card.tier === 'project' && /定制|个性化|专属|非标|特殊配置/.test(context.join(' '))) tags.add('客户差异')
  if (/变更|修订|修改项|改为|置换/.test(title + card.content)) tags.add('版本演进')
  if (/待确认|待澄清|待拍板/.test(title + card.content)) tags.add('待确认')
  if (card.tier === 'project' && /复盘|经验|案例|排查|方法/.test(title + card.cardType)) tags.add('可复用经验')
  if (card.tier === 'project' && /通用|标准化|可配置|优化建议|产品化|共性/.test(title + card.content)) tags.add('产品化建议')
  let path = match(topics, context) || '未分类'
  if (card.tier === 'project' && path === '产品设计/架构与方案') path = '业务方案/总体设计'
  if (card.tier === 'personal') {
    if (/写作|习惯/.test(title)) path = '个人方法/写作习惯'
    else if (/售前|投标/.test(title)) path = '售前方法/方案与投标'
    else if (/复盘|风险|避坑/.test(title)) path = '实践经验/风险与复盘'
  }
  if (project?.line === '售前' && /商机|竞品|投标|招标|报价/.test(title)) {
    path = '售前方案/' + (/报价/.test(title) ? '报价测算' : /商机/.test(title) ? '商机分析' : '投标与竞争')
  }
  const existing = [...paths].sort((a, b) => b.length - a.length).find((p) => {
    const term = p.split('/').pop()!
    return term.length >= 2 && title.includes(term)
  })
  const stage = match(phases, [origin.split('/')[0], title, origin]) || (card.tier === 'personal' ? '通用方法' : '日常业务')
  return { path: existing || path, stage, tags: [...tags], favorite: false, method: 'local', summary: '' }
}

export function duplicateGroups(cards: KnowledgeCard[]) {
  const groups = new Map<string, KnowledgeCard[]>()
  for (const c of cards) {
    const key = scopeOf(c) + '|' + knowledgeKey(c)
    const list = groups.get(key) || []
    list.push(c)
    groups.set(key, list)
  }
  return [...groups.values()].filter((list) => list.length > 1)
}

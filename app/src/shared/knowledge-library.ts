import { knowledgeKey } from './knowledge-comparison'
import type { KnowledgeCard } from './types/domain'
import { localPath, suggestedPath, TAXONOMY_VERSION } from './knowledge-taxonomy'
export { normalizePath } from './knowledge-taxonomy'

export interface Placement {
  taxonomyVersion?: number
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

export function scopeOf(c: Pick<KnowledgeCard, 'tier' | 'projectId' | 'productId'>) {
  if (c.tier === 'personal') return 'personal'
  return c.tier === 'product' ? 'product:' + c.productId : 'project:' + c.projectId
}

export function shortTitle(card: KnowledgeCard) {
  return card.title.replace(/\s*·\s*核心知识归纳$/, '')
}

const phases: [RegExp, string][] = [
  [/运维|生产环境/, '运维与复盘'], [/验收|签字/, '验收交付'], [/上线|试运行/, '上线与试运行'],
  [/uat|测试|验证/i, '测试与 UAT'], [/联调|研发|编码/, '开发与联调'],
  [/招标|投标|标书/, '招投标'], [/报价|估算|投入/, '工作量与报价'],
  [/调研|访谈|商机/, '调研与访谈'], [/蓝图|方案汇报/, '蓝图与方案'],
  [/详细设计|技术设计|prd|需求设计|原型/i, '需求与设计'], [/计划|立项/, '立项与计划'],
  [/复盘|回顾/, '运维与复盘']
]

export function inferPlacement(card: KnowledgeCard, file = '', paths: string[] = [],
  suggestion?: string | null, synonyms?: string[]): Placement {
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
  const proposed = suggestion && suggestedPath(suggestion, paths, synonyms)
  const path = proposed || localPath(title, card.content, file || (card.rawFileId ? origin : ''), paths)
  const stage = match(phases, [origin.split('/')[0], title, origin]) || (card.tier === 'personal' ? '通用方法' : '日常业务')
  return { taxonomyVersion: TAXONOMY_VERSION, path, stage, tags: [...tags], favorite: false, method: proposed ? 'ai' : 'local', summary: '' }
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

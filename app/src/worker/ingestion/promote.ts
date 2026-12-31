import { compareKnowledge } from '../../shared/knowledge-comparison'
import type { KnowledgeCard, PromoteEntityMatch, PromotePreview } from '../../shared/types/domain'
import type { Repositories } from '../db/seed'

/**
 * Desensitized Promotion Pipeline (Decision D5 / Redline R2):
 * Scans a product or project card for sensitive entities (client names, people, phones, emails, amounts, IPs),
 * produces a highlighted diff preview, and only writes to the personal universal tier after explicit user confirmation.
 */
export function buildPromotePreview(repos: Repositories, cardId: string): PromotePreview {
  const card = repos.kb.getCard(cardId)
  if (!card || card.projectReference || card.status !== 'active' || card.tier === 'personal') {
    throw new Error('请选择生效的产品或项目卡片')
  }
  return { sourceCard: card, ...maskPersonalKnowledge(repos, card.title, card.content) }
}

export function maskPersonalKnowledge(repos: Repositories, title: string, content: string) {
  const settings = repos.settings.getSettings()
  const entities: PromoteEntityMatch[] = []
  const seen = new Set<string>()

  const addEntity = (
    original: string,
    suggested: string,
    type: PromoteEntityMatch['type']
  ) => {
    const key = original.trim()
    if (!key || seen.has(key)) return
    seen.add(key)
    entities.push({ original: key, suggested, type })
  }

  const combined = `${title}\n${content}`

  // 1. Custom dict pairs
  const dictLines = (settings.desensitize.customDict || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  for (const line of dictLines) {
    const idx = line.indexOf('=>')
    if (idx > 0) {
      const orig = line.slice(0, idx).trim()
      const rep = line.slice(idx + 2).trim()
      if (orig && rep && combined.includes(orig)) {
        addEntity(orig, rep, 'custom')
      }
    }
  }

  // 2. Project client names
  for (const proj of repos.projects.listProjects(true)) {
    const client = proj.profile.client.split('（')[0]?.trim()
    const prefix = proj.name.split(' · ')[0]?.trim()
    for (const candidate of [client, prefix]) {
      if (candidate && candidate.length >= 2 && combined.includes(candidate)) {
        addEntity(candidate, '某行业客户', 'client')
      }
    }
  }

  for (const { name } of repos.projects.listProducts()) {
    if (name.length >= 2 && combined.includes(name)) addEntity(name, '某产品', 'custom')
  }

  // 3. People titles
  const personMatches = combined.match(/[\u4e00-\u9fa5]{1,2}(?:总监|经理|主管|部长|总裁|先生|女士)/g)
  if (personMatches) {
    for (const m of personMatches) {
      addEntity(m, '客户业务负责人', 'person')
    }
  }

  // 4. Phone & email
  const phones = combined.match(/\b1[3-9]\d{9}\b/g)
  if (phones) phones.forEach((m) => addEntity(m, '138****0000', 'phone_email'))
  const emails = combined.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)
  if (emails) emails.forEach((m) => addEntity(m, 'contact@example.com', 'phone_email'))

  // 5. Amounts & URLs/IPs
  const amounts = combined.match(/(?:¥|RMB|￥)\s?\d[\d,]*(?:\.\d+)?(?:\s*万)?|\d[\d,]*(?:\.\d+)?\s*[万亿]?元/gi)
  if (amounts) amounts.forEach((m) => addEntity(m, '某合同金额', 'amount'))
  const urls = combined.match(/https?:\/\/[^\s"'<>）。，；]+/gi)
  if (urls) urls.forEach((m) => addEntity(m, '内部服务地址', 'url_ip'))
  const ips = combined.match(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g)
  if (ips) ips.forEach((m) => addEntity(m, '内部服务地址', 'url_ip'))

  // Apply replacements longest-first
  const sorted = [...entities].sort((a, b) => b.original.length - a.original.length)
  let previewTitle = title
  let previewContent = content
  for (const e of sorted) {
    previewTitle = previewTitle.split(e.original).join(e.suggested)
    previewContent = previewContent.split(e.original).join(e.suggested)
  }

  return {
    entities,
    previewTitle,
    previewContent
  }
}

export function confirmPromoteCard(
  repos: Repositories,
  input: {
    sourceCardId: string
    title: string
    content: string
    cardType?: KnowledgeCard['cardType']
  }
): KnowledgeCard {
  const source = repos.kb.getCard(input.sourceCardId)
  if (!source || source.projectReference || source.tier === 'personal' || source.status !== 'active') {
    throw new Error('请选择生效的产品或项目卡片')
  }
  if (!input.title.trim() || !input.content.trim()) throw new Error('请填写标题和正文')

  const pool = repos.kb.extractionCandidates({ tier: 'personal', projectId: null, productId: null })
  const match = compareKnowledge(pool, { content: input.content, applicableCondition: null })
  if (match.kind === 'duplicate') throw new Error('个人层已有相同内容，未重复入库')
  const created = repos.kb.createCard({
    tier: 'personal',
    projectId: null,
    productId: null,
    cardType: input.cardType ?? '案例经验',
    status: match.kind === 'conflict' ? 'pending_review' : 'active',
    title: input.title.trim(),
    content: input.content.trim(),
    originLabel: source.tier === 'product' ? '产品知识脱敏沉淀' : '项目复盘脱敏沉淀',
    originAnchor: '',
    versionLabel: `脱敏晋升 · ${new Date().toISOString().slice(0, 10)}`,
    confidence: 100,
    promotedFromCardId: source.id
  })

  if (match.kind === 'conflict') {
    repos.kb.createConflict({ tier: 'personal', businessObject: created.title,
      oldCardId: match.card.id, newCardId: created.id, aiAdvice: match.evidence })
  }
  repos.settings.logAudit('kb:promote', 'knowledge_card', created.id, {
    fromTier: source.tier,
    toTier: 'personal'
  })

  return created
}

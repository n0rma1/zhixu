import { knowledgeKey } from './knowledge-comparison'
import type { KnowledgeCard } from './types/domain'

export const EXTRACTION_BATCH_SIZE = 8

export function extractionScope(card: KnowledgeCard) {
  return JSON.stringify([card.tier, card.projectId, card.productId])
}

export function eligibleSource(card: KnowledgeCard) {
  return card.status === 'active' && !card.projectReference && card.tier !== 'personal' && card.cardType !== '待确认项'
}

// Do not send a second copy of a source already promoted by another card in this space.
export function distinctSources(visible: KnowledgeCard[], selected: Set<string>, cards: KnowledgeCard[]) {
  const promoted = new Set(cards.filter(c => c.tier === 'personal').map(c => c.promotedFromCardId))
  const key = (c: KnowledgeCard) => extractionScope(c) + knowledgeKey(c)
  const seen = new Set(cards.filter(c => promoted.has(c.id)).map(key))
  return visible.filter(card => {
    if ((selected.size && !selected.has(card.id)) || !eligibleSource(card) || seen.has(key(card))) return false
    seen.add(key(card))
    return true
  })
}

export function extractionBatches(cards: KnowledgeCard[]) {
  const groups = new Map<string, string[]>()
  const batches: string[][] = []
  for (const card of cards) {
    const key = extractionScope(card)
    let batch = groups.get(key)
    if (!batch || batch.length === EXTRACTION_BATCH_SIZE) {
      batch = []
      groups.set(key, batch)
      batches.push(batch)
    }
    batch.push(card.id)
  }
  return batches
}

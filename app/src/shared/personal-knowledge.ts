import type { KnowledgeCard } from './types/domain'

export const EXTRACTION_BATCH_SIZE = 8

export function extractionScope(card: KnowledgeCard) {
  return JSON.stringify([card.tier, card.projectId, card.productId])
}

export function eligibleSource(card: KnowledgeCard) {
  return card.status === 'active' && card.tier !== 'personal' && card.cardType !== '待确认项'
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

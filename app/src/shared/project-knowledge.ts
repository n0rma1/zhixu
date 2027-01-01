import type { DataSource, KnowledgeCard, Project } from './types/domain'

export function isLinkedSource(project: Project, source: DataSource) {
  if (source.mixed) return !!source.archiveOwners?.some(key => key === 'project:' + project.id ||
    (project.line === '产品' && key === 'product:' + project.productId))
  return (source.tier === 'project' && source.projectId === project.id) ||
    (source.tier === 'product' && !!project.productId && source.productId === project.productId)
}

// Only product workspaces manage the linked baseline alongside their own project cards.
export function isWorkspaceCard(project: Project, card: KnowledgeCard) {
  if (card.status !== 'active' || card.projectReference) return false
  if (card.tier === 'project') return card.projectId === project.id
  return project.line === '产品' && !!project.productId &&
    card.tier === 'product' && card.productId === project.productId
}

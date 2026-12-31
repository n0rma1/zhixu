import type { DataSource, ProjectReference } from '../../shared/types/domain'

const segments = (p: string) => p.replace(/\\/g, '/').normalize('NFC').split('/').filter(Boolean)
const implementation = /^(?:\d+[.、_ \-]*)?(?:项目实施|实施项目|客户项目|项目交付|交付项目)(?:目录|资料|文档)?$/

// Match directory segments, never just a customer name in a document title.
export function productBoundary(sources: DataSource[]) {
  const roots = sources.filter(s => s.tier === 'project' && s.projectId)
    .map(s => ({ source: s, path: segments(s.rootPath) })).sort((a,b) => b.path.length - a.path.length)
  const products = new Map(sources.filter(s => s.tier === 'product').map(s => [s.id, segments(s.rootPath)]))
  return (sourceId: string, absPath: string, relPath: string): ProjectReference | undefined => {
    const product = products.get(sourceId)
    if (!product) return
    const path = segments(absPath)
    const match = roots.find(r => r.path.length > product.length && r.path.length < path.length &&
      r.path.every((part, i) => part === path[i]))
    if (match) return { projectId: match.source.projectId, name: match.source.name }
    if (segments(relPath).slice(0, -1).some(part => implementation.test(part))) {
      return { projectId: null, name: '未单独挂载的实施资料' }
    }
  }
}

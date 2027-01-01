import path from 'node:path'
import type { ExtractedCardsSchema } from '../../shared/schemas'
import type { ParsedChunk } from './parsers'
import { sha256Text } from '../db/utils'

export type ExtractedItem = typeof ExtractedCardsSchema._output[number]
export const SLIDE_GUIDE = [
  '输入是一段连续演示稿。按跨页主题归纳，关注正文、流程、决策、表格单位、口径和边界。过滤封面、目录、页脚、模板及致谢。',
  '仅引用本段可见页，originAnchor 必须是 P数字，跨页证据用 P2、P3。只列直接支持结论的页，不造页号。',
  '售前建议、规划、未决内容均用待确认项，不能视为已上线功能或正式承诺。讲者备注、图片 OCR 和图表缓存只作辅助证据，标明来源和不确定性。'
].join('\n')

const pageNumber = (c: ParsedChunk) => Number(c.originAnchor.match(/^P(\d+)\b/i)?.[1])
const proposal = /售前|投标|招标|商机|拟议|拟提供|计划支持|规划中|待评审|拟上线|尚未上线|待确认|建议方案|预计上线/

export function slideBatches(file: string, chunks: ParsedChunk[], presales: boolean, useLlm: boolean) {
  const groups: ParsedChunk[][] = []
  const groupSize = 6
  const limit = 9000
  // Bound each request without dropping late pages or dense tables.
  let current: ParsedChunk[] = []
  let size = 0
  for (const c of chunks) {
    for (let i = 0; i < c.content.length; i += limit) {
      const content = c.content.slice(i, i + limit)
      if (current.length >= groupSize || size + content.length > limit) {
        groups.push(current)
        current = []
        size = 0
      }
      current.push({ ...c, content })
      size += content.length
    }
  }
  if (current.length) groups.push(current)
  const proposed = presales || proposal.test(file)
  return groups.map(group => ({
    group, proposed,
    digest: sha256Text(JSON.stringify(['slides-v1', useLlm, proposed,
      group.map(c => [c.originAnchor, c.content])]))
  }))
}

function citedPages(anchor: string, pages: ParsedChunk[]) {
  const numbers = new Set<number>()
  for (const token of anchor.trim().split(/[、,，;；]/)) {
    const match = token.trim().match(/^P(\d+)(?:\s*[-–—至]\s*P?(\d+))?(?:\s+·\s+.*)?$/i)
    if (!match) return []
    const start = Number(match[1])
    const end = Number(match[2] || match[1])
    if (!start || end < start || end - start >= pages.length) return []
    for (let n = start; n <= end; n++) numbers.add(n)
  }
  const cited = pages.filter(c => numbers.has(pageNumber(c)))
  return cited.length === numbers.size ? cited : []
}

function pageLabel(pages: ParsedChunk[]) {
  return pages.map(c => 'P' + pageNumber(c)).join('、') + (pages[0].originAnchor.match(/ · .+/)?.[0] || '')
}

export function localSlideSummary(file: string, pages: ParsedChunk[]): ExtractedItem[] {
  const useful = pages.filter(c => c.content.length >= 5 && !/^(目录|感谢观看|谢谢大家|THANK YOU|CONTENTS)$/i.test(c.content.trim()))
  if (!useful.length) return []
  const title = useful[0].originAnchor.split(' · ').slice(1).join(' · ') || path.basename(file, path.extname(file))
  const content = useful.map(c => c.content.slice(0, Math.floor(1200 / useful.length))).join('\n')
  return [{ title: title.slice(0, 110) + ' · 演示稿摘录', content, cardType: '案例经验',
    originAnchor: useful.map(c => 'P' + pageNumber(c)).join('、'), confidence: 70 }]
}

export function verifySlideItems(items: ExtractedItem[], pages: ParsedChunk[], proposed: boolean) {
  return items.map(item => {
    const cited = citedPages(item.originAnchor, pages)
    if (!cited.length) throw new Error('演示稿页码无效，改用本地页段摘录')
    const evidence = cited.map(c => c.content).join('\n')
    const tentative = proposed || proposal.test(evidence + '\n' + item.title + '\n' + item.content)
    const auxiliary = /【讲者备注|【图片 OCR/.test(evidence)
    const reason = tentative ? '拟议内容，非正式承诺' : auxiliary ? '含备注或 OCR，需核对原页' : ''
    const originAnchor = pageLabel(cited)
    if (!reason) return { ...item, originAnchor }
    return {
      ...item, originAnchor,
      content: '【' + reason + '】' + item.content,
      applicableCondition: [reason, item.applicableCondition].filter(Boolean).join(' · '),
      cardType: '待确认项' as const
    }
  })
}

import type {
  CitationSnapshot,
  Deliverable,
  DeliverableContent,
  OpenItem,
  QaCheckItem,
  QaResult,
  Template
} from '../../shared/types/domain'
import { genId } from '../db/utils'

export interface QaCheckContext {
  content: DeliverableContent
  mode: Deliverable['mode']
  template: Template
  citations: CitationSnapshot[]
  otherProjectClients: string[]
  upstreamReqIds?: string[]
  existingOpenItems?: OpenItem[]
}

export function extractFullTextFromContent(content: DeliverableContent): string {
  const parts: string[] = []
  if (content.sections) {
    for (const s of content.sections) {
      parts.push(s.title, s.body)
    }
  }
  if (content.rows) {
    for (const row of content.rows) {
      if (Array.isArray(row)) {
        parts.push(row.join(' '))
      } else {
        parts.push(`${row.name} ${row.kind} ${row.note}`)
      }
    }
  }
  if (content.slides) {
    for (const sl of content.slides) {
      parts.push(sl.title, sl.sub, ...(sl.bullets || []), sl.note)
    }
  }
  return parts.join('\n')
}

export function extractOpenItemsFromText(
  fullText: string,
  existing: OpenItem[] = []
): OpenItem[] {
  const found = new Set<string>()
  const regex = /【待确认[：:]?\s*([^】]{2,140})】/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(fullText)) !== null) {
    const clean = match[1].trim()
    if (clean) found.add(clean)
  }

  const byText = new Map(existing.map((e) => [e.text, e]))
  const result: OpenItem[] = [...existing]
  for (const txt of found) {
    if (!byText.has(txt)) {
      result.push({ id: genId('oi'), text: txt, converted: false })
    }
  }
  return result
}

export function extractReqIds(text: string): string[] {
  const matches = text.match(/\bREQ-\d{2,4}\b/g) || []
  return Array.from(new Set(matches))
}

/**
 * Deterministic Automated QA Checker (Design Doc §5.3.2 & V0.1 Defect I04 Guard):
 * 1. Structural completeness against template sections/columns
 * 2. Citation index bounds validation [1..N] (catches out-of-range fabricated citations)
 * 3. Cross-project client name leak scanner (Redline R2)
 * 4. Open-item extraction & unconverted todo reminder
 * 5. Upstream REQ-xxx coverage check for test case deliverables
 * 6. Mode-specific checks (ppt-master speaker notes, estimate assumptions)
 */
export function runDeterministicQaCheck(ctx: QaCheckContext): {
  qaResult: QaResult
  openItems: OpenItem[]
} {
  let score = 100
  const items: QaCheckItem[] = []
  const fullText = extractFullTextFromContent(ctx.content)

  // 1. Structure completeness
  if (ctx.mode === 'doc' || ctx.mode === 'proto') {
    const requiredTitles = ctx.template.sections.filter((s) => s.req).map((s) => s.title)
    const presentTitles = new Set((ctx.content.sections || []).map((s) => s.title.trim()))
    const missing = requiredTitles.filter((t) => !presentTitles.has(t.trim()))
    if (missing.length === 0) {
      items.push({
        ok: true,
        text: `结构完整：已覆盖全部 ${ctx.content.sections?.length || 0} 个章节`,
        severity: 'info'
      })
    } else {
      score -= Math.min(30, missing.length * 15)
      items.push({
        ok: false,
        text: `缺少必填章节：${missing.join('、')}`,
        severity: 'error'
      })
    }
  } else if (ctx.mode === 'table') {
    const rowCount = ctx.content.rows?.length || 0
    if (rowCount > 0) {
      items.push({ ok: true, text: `表格结构完整，共 ${rowCount} 行数据`, severity: 'info' })
    } else {
      score -= 20
      items.push({ ok: false, text: '表格尚无数据行', severity: 'error' })
    }
  } else if (ctx.mode === 'ppt') {
    const slides = ctx.content.slides || []
    const missingNotes = slides.filter((s) => !s.note || !s.note.trim()).length
    if (slides.length > 0 && missingNotes === 0) {
      items.push({
        ok: true,
        text: `ppt-master 16:9 矢量结构完整（${slides.length} 页），每页均含演讲备注`,
        severity: 'info'
      })
    } else if (slides.length > 0) {
      score -= 5
      items.push({
        ok: false,
        text: `有 ${missingNotes} 页幻灯片缺少演讲者备注（Speaker Notes）`,
        severity: 'warn'
      })
    }
  }

  // 2. Citation bounds check [1..N] (Defect I04 prevention)
  const maxCite = ctx.citations.length
  const citeMatches = Array.from(fullText.matchAll(/\[(\d+)\]/g)).map((m) => Number(m[1]))
  const outOfBounds = citeMatches.filter((n) => n < 1 || n > maxCite)
  if (outOfBounds.length > 0) {
    score -= 20
    items.push({
      ok: false,
      text: `检测到越界引用编号 ${Array.from(new Set(outOfBounds)).map((x) => `[${x}]`).join('、')}（当前仅锁定 ${maxCite} 张知识卡片）`,
      severity: 'error'
    })
  } else if (maxCite > 0) {
    items.push({
      ok: true,
      text: `全部引用编号均落在已锁定知识快照 [1]-[${maxCite}] 合法范围内`,
      severity: 'info'
    })
  }

  // 3. Cross-project sensitive client name leak blocker (Redline R2)
  const leaked = ctx.otherProjectClients.filter((name) => name && fullText.includes(name))
  if (leaked.length > 0) {
    score -= 30
    items.push({
      ok: false,
      text: `跨项目敏感词预警：正文出现其他项目客户实体「${leaked.join('、')}」，请立即核查清理`,
      severity: 'error'
    })
  } else {
    items.push({ ok: true, text: '跨项目隔离扫描通过，未发现其他客户敏感实体', severity: 'info' })
  }

  // 4. Open items extraction & unconverted reminder
  const openItems = extractOpenItemsFromText(fullText, ctx.existingOpenItems || [])
  const unconverted = openItems.filter((o) => !o.converted)
  if (unconverted.length > 0) {
    score -= 4
    items.push({
      ok: false,
      text: `包含 ${unconverted.length} 项【待确认】未转为项目待办，建议在「待确认」面板一键转换`,
      severity: 'warn'
    })
  }

  // 5. Upstream REQ-xxx coverage check for test cases
  if (ctx.template.code === 'test' && ctx.upstreamReqIds && ctx.upstreamReqIds.length > 0) {
    const uncovered = ctx.upstreamReqIds.filter((reqId) => !fullText.includes(reqId))
    if (uncovered.length === 0) {
      items.push({
        ok: true,
        text: `上游需求覆盖率 100%（${ctx.upstreamReqIds.join(', ')}）`,
        severity: 'info'
      })
    } else {
      score -= 12
      items.push({
        ok: false,
        text: `上游需求编号未完全覆盖，缺少：${uncovered.join('、')}`,
        severity: 'warn'
      })
    }
  }

  // 6. Estimate table assumption check
  if (ctx.mode === 'table' && ctx.content.tableMeta?.type === 'estimate') {
    const rows = (ctx.content.rows || []) as Array<{ note?: string }>
    const missingNote = rows.filter((r) => !r.note || r.note.trim().length < 3).length
    if (missingNote > 0) {
      score -= 8
      items.push({
        ok: false,
        text: `有 ${missingNote} 条工作量估算缺少前提假设说明`,
        severity: 'warn'
      })
    } else {
      items.push({ ok: true, text: '全部工作量估算项均附带前提假设，对外报价须人工最终核定', severity: 'info' })
    }
  }

  return {
    qaResult: {
      score: Math.max(0, Math.min(100, score)),
      items,
      checkedAt: new Date().toISOString()
    },
    openItems
  }
}
